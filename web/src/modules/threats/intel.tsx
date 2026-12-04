import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BookOpenCheck, Database, ExternalLink, Fingerprint, Plug, Rss, ShieldQuestion } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { get, post } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtNumber, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useInvalidate, useRecord } from '@/hooks/use-resource';
import { useAuth } from '@/providers/auth-provider';
import { KpiCard } from '@/components/app/kpi-card';
import { Freshness, Page, Section } from '@/components/app/page';
import { FieldList, RelatedList } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { CardSkeleton, EmptyState, ErrorState } from '@/components/app/states';
import { DemoBadge, SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { AssetLink } from '@/modules/assets/shared';
import { ActionPanel, Field, KpiGrid, Notice } from './common';

interface Feed {
  id: string; ref: string; name: string; provider: string; feed_type: string; status: string; last_refreshed?: string; indicator_count: number;
  license_note?: string; is_stale: boolean; matched_indicator_count: number; integration_name?: string; integration_status?: string;
}
interface Overview {
  feeds: Feed[]; byType: { label: string; value: number }[]; refreshedAt: string;
  stats: { indicators: number; matched_indicators: number; matched_assets: number; high_conf_matches: number; feeds: number; staleFeeds: number; demoFeeds: number };
  advisories: { id: string; ref: string; advisory_id: string; vendor: string; title: string; severity: string; published_at: string; matched_asset_count: number; review_status: string; source: string; url?: string; cves: string[] }[] | null;
}

const IOC_COLUMNS: ColumnSpec<any>[] = [
  { key: 'ioc_type', label: 'Type', kind: 'status', width: 120 },
  { key: 'value', label: 'Indicator', width: 260, render: (r) => <span className="font-mono text-xs break-all">{r.value}</span> },
  { key: 'description', label: 'Description', width: 280, render: (r) => <span className="line-clamp-2 text-xs">{r.description ?? '—'}</span> },
  { key: 'confidence', label: 'Confidence', kind: 'status', width: 110 },
  { key: 'matched_count', label: 'Matching assets', width: 130, render: (r) => r.matched_count ? <span className="font-medium text-danger tabular">{r.matched_count} matched</span> : <span className="text-muted-foreground">No match</span> },
  { key: 'feed_name', label: 'Source feed', width: 200, render: (r) => <span className="truncate">{r.feed_name ?? 'Manual entry'}{r.provider ? <span className="block text-[0.6875rem] text-muted-foreground truncate">{r.provider}</span> : null}</span> },
  { key: 'threat_actor', label: 'Threat actor', width: 150 },
  { key: 'last_seen', label: 'Last reported', kind: 'relative', width: 120 },
  { key: 'first_seen', label: 'First reported', kind: 'date', hidden: true },
];
const IOC_FILTERS: FilterSpec[] = [{ key: 'ioc_type' }, { key: 'confidence' }, { key: 'feed_id', label: 'Feed' }, { key: 'threat_actor', kind: 'enum', facet: true }];

export default function ThreatIntelPage() {
  const { can } = useAuth();
  const ov = useQuery({ queryKey: ['r', 'threat_feeds', 'overview'], queryFn: () => get<Overview>('/threat-intel/overview'), refetchInterval: 5 * 60_000 });
  const d = ov.data;
  const [review, setReview] = useState<Feed | null>(null);
  return (
    <Page title="Threat Intelligence"
      description="Indicators and advisories from connected intelligence feeds, matched against your OT asset inventory. Each item keeps its source attribution and licence terms."
      actions={<Freshness at={d?.refreshedAt} onRefresh={() => ov.refetch()} refreshing={ov.isFetching} />}>
      {ov.isError ? <Card><ErrorState error={ov.error} onRetry={() => ov.refetch()} /></Card> : (
        <>
          {!!d?.stats.staleFeeds && (
            <Notice tone="warn" title={`${d.stats.staleFeeds} feed${d.stats.staleFeeds === 1 ? ' is' : 's are'} stale or failing`}>
              Indicator matches from stale feeds may be outdated, and new threats may be missing. Feeds are refreshed by their connected integration — check its status in Integrations.
            </Notice>
          )}
          {!!d?.stats.demoFeeds && <Notice tone="neutral" icon={<ShieldQuestion />} title="Demonstration feeds">Feeds marked “Demo data” contain synthetic indicators for evaluation only. They do not describe real threat actors or infrastructure.</Notice>}
          <KpiGrid cols={4}>
            <KpiCard index={0} label="Connected feeds" value={d?.stats.feeds} icon={<Rss />} tone={d?.stats.staleFeeds ? 'warn' : 'neutral'} definition="Threat-intelligence feeds configured for this organisation, including demonstration feeds." footnote={`${d?.stats.staleFeeds ?? 0} stale (no refresh in 7 days)`} />
            <KpiCard index={1} label="Indicators" value={d?.stats.indicators} icon={<Fingerprint />} definition="Indicators of compromise held from all feeds and manual entries." />
            <KpiCard index={2} label="Indicators matching assets" value={d?.stats.matched_indicators} tone={d?.stats.matched_indicators ? 'bad' : 'good'} icon={<Database />}
              definition="Indicators that matched at least one asset (by IP, hash, CVE or protocol signature) in your inventory." footnote={`${d?.stats.high_conf_matches ?? 0} high-confidence`} />
            <KpiCard index={3} label="Assets with matches" value={d?.stats.matched_assets} tone={d?.stats.matched_assets ? 'warn' : 'good'} definition="Distinct assets in your site scope matched by any indicator." />
          </KpiGrid>

          <Section title="Feeds" description="Status, freshness, source attribution and licence. OT Security Operations does not redistribute feed content outside your organisation.">
            {ov.isLoading ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <CardSkeleton key={i} rows={4} />)}</div>
              : !d?.feeds.length ? <Card><EmptyState icon={<Rss />} title="No threat-intelligence feeds connected" description="Connect a feed (e.g. a sector ISAC, vendor PSIRT or commercial provider) under Integrations to match indicators against assets."
                action={can('integrations:read') && <Button asChild variant="outline"><Link to="/integrations"><Plug className="size-4" />Open Integrations</Link></Button>} /></Card>
              : (
                <div className="flex flex-col gap-4 min-w-0">
                <FeedReviewPanel feed={review} onClose={() => setReview(null)} />
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {d.feeds.map((f) => <FeedCard key={f.id} f={f} onReview={can('threats:write') && f.is_stale ? () => setReview(f) : undefined} />)}
                </div>
                </div>
              )}
          </Section>

          {d?.advisories !== null && (
            <Section title="Vendor advisories relevant to your assets" description="Most relevant first: advisories that match inventoried products, then unreviewed ones."
              actions={<Button size="sm" variant="outline" asChild><Link to="/patches/advisories"><BookOpenCheck className="size-3.5" />All vendor advisories</Link></Button>}>
              <RelatedList rows={d?.advisories ?? []} href={() => '/patches/advisories'} empty={ov.isLoading ? 'Loading…' : 'No vendor advisories recorded.'}
                columns={[
                  { key: 'advisory_id', label: 'Advisory', render: (a) => <span className="font-mono text-xs">{a.advisory_id}</span> },
                  { key: 'title', label: 'Title', render: (a) => <span className="line-clamp-1">{a.vendor} — {a.title}</span> },
                  { key: 'severity', label: 'Severity', render: (a) => <SeverityBadge value={a.severity} /> },
                  { key: 'matched_asset_count', label: 'Matching assets', render: (a) => a.matched_asset_count ? <span className="font-medium text-danger tabular">{a.matched_asset_count}</span> : <span className="text-muted-foreground">0</span> },
                  { key: 'review_status', label: 'Review', render: (a) => <StatusBadge value={a.review_status} /> },
                  { key: 'published_at', label: 'Published', render: (a) => fmtDate(a.published_at) },
                  { key: 'source', label: 'Source', render: (a) => <span className="text-xs">{a.source}</span> },
                ]} />
            </Section>
          )}

          <Section title="Indicators" description="Select an indicator to see the assets it matched. Treat matches from stale feeds as leads to verify, not conclusions.">
            <ResourceTable resource="indicators" columns={IOC_COLUMNS} filters={IOC_FILTERS} defaultSort="-matched_count" selectable={false}
              searchPlaceholder="Search indicator value, description or actor…" exportTitle="Threat indicators"
              drawer={(r) => <IndicatorDrawer id={r.id} />} drawerTitle={(r) => <span className="font-mono text-sm break-all">{r.value}</span>}
              emptyState={<EmptyState icon={<Fingerprint />} title="No indicators yet" description="Indicators arrive from connected feeds. They are matched against asset IPs, file hashes, CVEs and protocol signatures." />} />
          </Section>
        </>
      )}
    </Page>
  );
}

function FeedCard({ f, onReview }: { f: Feed; onReview?: () => void }) {
  return (
    <div className={cn('rounded-xl border bg-card p-4 flex flex-col gap-3', f.is_stale ? 'border-warning/40' : 'border-border')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium text-mono truncate">{f.name}</div>
          <div className="text-xs text-muted-foreground truncate">Source: {f.provider} · {humanize(f.feed_type)}</div>
        </div>
        {f.status === 'demo' ? <DemoBadge /> : <StatusBadge value={f.status} />}
      </div>
      <FieldList columns={2} items={[
        { label: 'Last refreshed', value: f.last_refreshed ? <span title={fmtDateTime(f.last_refreshed, undefined, true)} className={cn(f.is_stale && 'text-warning font-medium')}>{fmtRelative(f.last_refreshed)}{f.is_stale ? ' · stale' : ''}</span> : <span className="text-warning">Never</span> },
        { label: 'Indicators', value: `${fmtNumber(f.indicator_count)} (${fmtNumber(f.matched_indicator_count)} matching)` },
        { label: 'Integration', value: f.integration_name ? <span>{f.integration_name} · <StatusBadge value={f.integration_status} /></span> : f.status === 'demo' ? 'Built-in demonstration data' : 'Not linked to an integration' },
      ]} />
      <div className="text-xs text-muted-foreground border-t border-border pt-2"><span className="font-medium text-secondary-foreground">Licence & attribution: </span>{f.license_note ?? 'Not recorded — confirm redistribution terms with the provider.'}</div>
      {onReview && <Button size="sm" variant="outline" className="self-start" onClick={onReview}>Record stale-feed review</Button>}
    </div>
  );
}

function IndicatorDrawer({ id }: { id: string }) {
  const rec = useRecord<any>('indicators', id);
  if (rec.isLoading) return <p className="p-5 text-sm text-muted-foreground">Loading…</p>;
  if (!rec.data) return <ErrorState error={rec.error} />;
  const i = rec.data.data;
  const stale = i.feed_refreshed && Date.now() - new Date(i.feed_refreshed).getTime() > 7 * 86400_000;
  return (
    <div className="p-5 flex flex-col gap-5">
      {stale && <Notice tone="warn">The source feed was last refreshed {fmtRelative(i.feed_refreshed)}. Verify the indicator is still current before acting on a match.</Notice>}
      <FieldList columns={2} items={[
        { label: 'Type', value: humanize(i.ioc_type) }, { label: 'Confidence', value: <StatusBadge value={i.confidence} tone="neutral" /> },
        { label: 'Source feed', value: i.feed_name ?? 'Manual entry' }, { label: 'Provider', value: i.provider },
        { label: 'Threat actor', value: i.threat_actor }, { label: 'Last reported', value: fmtDateTime(i.last_seen) },
        { label: 'Description', value: i.description, wide: true },
      ]} />
      <RelatedList title={`Matching assets (${rec.data.related.assets?.length ?? 0})`} rows={rec.data.related.assets} href={(a) => `/assets/${a.id}`} empty="No inventoried asset in your scope matches this indicator."
        columns={[
          { key: 'name', label: 'Asset', render: (a) => <AssetLink id={a.id} name={a.name} refId={a.ref} /> },
          { key: 'criticality', label: 'Criticality', render: (a) => <span className="inline-flex gap-1"><SeverityBadge value={a.criticality} /><SafetyBadge value={a.safety_relevant} /></span> },
          { key: 'site_name', label: 'Site' }, { key: 'zone_name', label: 'Zone' },
        ]} />
      <p className="text-xs text-muted-foreground"><ExternalLink className="inline size-3" aria-hidden /> If a match is confirmed, raise or link an alert and escalate it to an incident. Indicator matching never blocks traffic or changes OT systems.</p>
    </div>
  );
}

function FeedReviewPanel({ feed, onClose }: { feed: Feed | null; onClose: () => void }) {
  const [note, setNote] = useState('');
  const invalidate = useInvalidate();
  return (
    <ActionPanel open={!!feed} onOpenChange={(o) => { if (!o) { onClose(); setNote(''); } }} title={`Review stale feed: ${feed?.name ?? ''}`} submitLabel="Record review" disabled={note.trim().length < 3}
      description="Records that the stale feed was reviewed (e.g. provider outage confirmed, ticket raised). It does not refresh the feed — that is done by the connected integration."
      onSubmit={async () => { await post(`/threat-intel/feeds/${feed!.id}/review`, { note }); invalidate('threat_feeds'); toast.success('Review recorded'); setNote(''); }}>
      <Field label="Review note" htmlFor="feed-note" required><Textarea id="feed-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </ActionPanel>
  );
}
