import { useState } from 'react';
import { Pencil, Settings2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { patch } from '@/lib/api';
import { humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate, useResourceList } from '@/hooks/use-resource';
import { FieldList, Panel, RelatedList } from '@/components/app/record-detail';
import { BoolBadge, Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, DialogField } from '../asset-actions';
import { CollectorHealth } from './collectors-tab';
import type { DiscoveryOverview } from './discovery-page';

const CIDR = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}(\/([0-9]|[12]\d|3[0-2]))?$/;

export function ScopeTab({ overview }: { overview?: DiscoveryOverview }) {
  const { can } = useAuth();
  const invalidate = useInvalidate();
  const collectors = useResourceList<any>('collectors', { pageSize: 200, sort: 'name' }, { enabled: can('integrations:read') });
  const [edit, setEdit] = useState<any | null>(null);
  const [text, setText] = useState('');
  const p = overview?.policy;
  const entries = text.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
  const invalid = entries.filter((s) => !CIDR.test(s) && !/^span:[\w./-]{1,60}$/.test(s));
  return (
    <div className="grid gap-5 xl:grid-cols-[380px_minmax(0,1fr)]">
      <Panel title="Organisation discovery policy" description="Applies to every collector and assessment request."
        actions={can('admin:read') && <Button size="sm" variant="outline" asChild><Link to="/admin/discovery"><Settings2 className="size-3.5" />Configure</Link></Button>}>
        {!p ? <p className="text-sm text-muted-foreground">Loading…</p> : (
          <FieldList columns={1} items={[
            { label: 'Default discovery mode', value: <span className="font-medium">{humanize(p.defaultMode)} (listen only)</span> },
            { label: 'Active assessment requires approval', value: <BoolBadge value={p.activeAssessmentRequiresApproval} /> },
            { label: 'Respect blackout windows', value: <BoolBadge value={p.respectBlackouts} /> },
            { label: 'Excluded asset categories', value: p.excludedCategories?.length ? <Tags values={p.excludedCategories} max={10} /> : 'None', hint: 'Never targeted by active assessment' },
            { label: 'Excluded address ranges', value: p.excludedRanges?.length ? <Tags values={p.excludedRanges} max={10} /> : 'None' },
            { label: 'Collector considered stale after', value: `${p.staleAfterHours} hours without a heartbeat` },
          ]} />
        )}
      </Panel>
      <div className="flex flex-col gap-5 min-w-0">
        <ActionPanel open={!!edit} onOpenChange={(o) => !o && setEdit(null)} title={`Collection scope — ${edit?.name ?? ''}`} submitLabel="Save scope" disabled={invalid.length > 0}
          description="Narrowing the scope reduces what the collector reports; it never makes the collector send traffic."
          onSubmit={async () => { await patch(`/r/collectors/${edit.id}`, { scope: entries }); invalidate('collectors'); toast.success('Scope updated'); }}>
          <DialogField label="Ranges and span ports" htmlFor="scope-text" help="One per line: CIDR (10.10.0.0/16) or span:SWITCH/PORT." error={invalid.length ? `Not valid: ${invalid.join(', ')}` : undefined}>
            <Textarea id="scope-text" rows={6} value={text} onChange={(e) => setText(e.target.value)} className="font-mono text-xs" />
          </DialogField>
        </ActionPanel>
      <RelatedList title="Collector scope" rows={collectors.data?.data}
        empty={!can('integrations:read') ? 'Collector scope requires Integrations read access.' : collectors.isLoading ? 'Loading…' : 'No collectors registered yet — register one in Passive sources & collectors.'}
        columns={[
          { key: 'name', label: 'Collector', render: (c) => <span className="flex flex-col"><span className="font-medium">{c.name}</span><span className="text-xs text-muted-foreground">{c.site_name ?? 'No site'}</span></span> },
          { key: 'status', label: 'Health', render: (c) => <CollectorHealth c={c} staleHours={p?.staleAfterHours} /> },
          { key: 'scope', label: 'Monitored ranges & span ports', render: (c) => c.scope?.length ? <Tags values={c.scope} max={6} /> : <span className="text-xs text-warning">Not defined — everything mirrored to the port is observed</span> },
          { key: 'protocols', label: 'Protocols', render: (c) => <Tags values={c.protocols} max={4} /> },
          { key: 'edit', label: '', render: (c) => can('integrations:write') ? <Button variant="ghost" mode="icon" size="sm" aria-label={`Edit scope of ${c.name}`} onClick={(e) => { e.stopPropagation(); setEdit(c); setText((c.scope ?? []).join('\n')); }}><Pencil className="size-3.5" /></Button> : null },
        ]} />
      </div>
    </div>
  );
}
