import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleHelp, Radar, SearchCheck, ShieldQuestion } from 'lucide-react';
import { get } from '@/lib/api';
import { humanize } from '@/lib/format';
import { useAction } from '@/hooks/use-resource';
import { EnumSelect } from '@/components/app/pickers';
import { Pill, StatusBadge } from '@/components/app/status';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, Field } from './kit';

export interface VulnRow {
  id: string; ref: string; cve?: string; title: string; description?: string; severity: string; cvss_score?: number | string | null; cvss_vector?: string; scoring_source?: string;
  advisory_id?: string; advisory_code?: string; vendor?: string; product?: string; affected_versions?: string; fixed_versions?: string; discovery_source: string;
  confidence: 'confirmed' | 'suspected' | 'needs_validation'; exploit_status: string; exploit_source?: string | null; network_exposure: string;
  priority_score?: number | null; priority?: string | null; priority_factors?: any; operational_impact?: string; remediation?: string; compensating_controls?: string;
  patch_available: boolean; site_id?: string; site_name?: string; owner_id?: string; owner_name?: string; due_date?: string; status: string; reference_urls?: string[];
  first_detected: string; last_verified?: string; retest_status: string; retest_evidence?: string; affected_asset_count: number; max_asset_criticality?: number | null;
  overdue?: boolean; age_days?: number; created_at: string; updated_at: string;
}

export const CONFIDENCE_META: Record<string, { label: string; tone: 'good' | 'warn' | 'info'; icon: typeof SearchCheck; help: string }> = {
  confirmed: { label: 'Confirmed', tone: 'good', icon: SearchCheck, help: 'Version or behaviour verified on the asset (authenticated check, vendor tool or manual verification).' },
  suspected: { label: 'Suspected version match', tone: 'warn', icon: ShieldQuestion, help: 'Inferred from a passive fingerprint or advisory match; not yet verified on the asset.' },
  needs_validation: { label: 'Needs validation', tone: 'info', icon: CircleHelp, help: 'Imported or low-fidelity evidence. Validate before acting or prioritising.' },
};

export function ConfidenceBadge({ value }: { value?: string | null }) {
  const m = value ? CONFIDENCE_META[value] : null;
  if (!m) return <StatusBadge value={null} />;
  const Icon = m.icon;
  return <Pill tone={m.tone} icon={<Icon aria-hidden />} title={m.help}>{m.label}</Pill>;
}

/** Exploit information is only shown as a fact when a connected/recorded source supports it. */
export function ExploitInfo({ status, source, compact }: { status?: string | null; source?: string | null; compact?: boolean }) {
  if (!source) {
    return <span className="text-xs text-muted-foreground" title="No connected exploit intelligence source has reported on this finding">{compact ? 'No source' : 'Not reported — no connected exploit source'}</span>;
  }
  const tone = status === 'known_exploited' ? 'bad' : status === 'poc_available' ? 'warn' : 'neutral';
  return (
    <span className="inline-flex flex-col gap-0.5 min-w-0">
      <Pill tone={tone as any} icon={<Radar aria-hidden />}>{humanize(status)}</Pill>
      {!compact && <span className="text-[0.6875rem] text-muted-foreground truncate" title={source}>Source: {source}</span>}
    </span>
  );
}

export const VULN_STATUS = ['open', 'triaged', 'in_remediation', 'mitigated', 'remediated', 'risk_accepted', 'false_positive'];
export const EXPOSURE = ['internet', 'enterprise', 'ot_only', 'isolated', 'unknown'];

// ---- Priority model --------------------------------------------------------------------------------

export interface PriorityModel {
  model: string; weights: Record<string, number>; factors: Record<string, Record<string, number>>; bands: { priority: string; min: number }[];
  formula: string; notes: string[]; lastRecalculated: { at: string; by: string } | null;
}
export function usePriorityModel() {
  return useQuery({ queryKey: ['vulns', 'priority-model'], queryFn: () => get<PriorityModel>('/vulns/prioritisation/model'), staleTime: 60_000 });
}

const CRIT_RANK = ['unknown', 'low', 'medium', 'high', 'critical'];
/** Per-factor contributions; uses stored contributions when present, otherwise derives them from the model. */
export function breakdown(v: VulnRow, m?: PriorityModel) {
  const f = v.priority_factors ?? {};
  if (f.contributions) return { contributions: f.contributions as Record<string, number>, factors: f };
  if (!m) return null;
  const crit = f.criticality ?? CRIT_RANK[v.max_asset_criticality ?? 0] ?? 'unknown';
  const controls = f.controlsState ?? (v.status === 'mitigated' && v.compensating_controls ? 'verified' : v.compensating_controls ? 'documented' : 'none');
  const W = m.weights, F = m.factors;
  const c = {
    severity: W.severity * (F.severity[v.severity] ?? 0.5),
    criticality: W.criticality * (F.criticality[crit] ?? 0.5),
    exposure: W.exposure * (F.exposure[v.network_exposure] ?? 0.6),
    exploit: W.exploit * (F.exploit[v.exploit_status] ?? 0.5),
    confidence: W.confidence * (F.confidence[v.confidence] ?? 0.4),
    compensatingControls: -(controls === 'verified' ? W.compensatingControlCredit : controls === 'documented' ? W.compensatingControlCredit * 0.5 : 0),
  };
  return { contributions: Object.fromEntries(Object.entries(c).map(([k, n]) => [k, Math.round(n * 10) / 10])), factors: { ...f, criticality: crit, controlsState: controls } };
}

export const FACTOR_LABEL: Record<string, string> = {
  severity: 'Severity', criticality: 'Asset criticality', exposure: 'Network exposure', exploit: 'Exploit status', confidence: 'Evidence confidence', compensatingControls: 'Compensating controls',
};

export function PriorityBreakdown({ v, model }: { v: VulnRow; model?: PriorityModel }) {
  const b = breakdown(v, model);
  if (!b) return <p className="text-sm text-muted-foreground">Priority model not loaded.</p>;
  const max = model?.weights ?? { severity: 35, criticality: 25, exposure: 15, exploit: 15, confidence: 10, compensatingControlCredit: 15 };
  const valueOf: Record<string, string> = {
    severity: humanize(v.severity), criticality: humanize(b.factors.criticality), exposure: humanize(v.network_exposure), exploit: v.exploit_source ? humanize(v.exploit_status) : `${humanize(v.exploit_status)} (no connected source)`,
    confidence: CONFIDENCE_META[v.confidence]?.label ?? humanize(v.confidence), compensatingControls: humanize(b.factors.controlsState ?? 'none'),
  };
  return (
    <div className="flex flex-col gap-2" role="table" aria-label="Priority score breakdown">
      {Object.entries(b.contributions).map(([k, n]) => {
        const cap = k === 'compensatingControls' ? max.compensatingControlCredit : (max as any)[k] ?? 1;
        const pct = cap ? Math.min(100, (Math.abs(n) / cap) * 100) : 0;
        return (
          <div key={k} role="row" className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_3.5rem] items-center gap-3 text-sm">
            <span role="cell" className="min-w-0"><span className="block text-xs text-muted-foreground">{FACTOR_LABEL[k] ?? k}</span><span className="truncate block">{valueOf[k]}</span></span>
            <span role="cell" className="h-1.5 rounded-full bg-accent overflow-hidden" aria-hidden>
              <span className={n < 0 ? 'block h-full bg-success' : 'block h-full bg-primary'} style={{ width: `${pct}%` }} />
            </span>
            <span role="cell" className="tabular text-right text-xs">{n > 0 ? '+' : ''}{n}</span>
          </div>
        );
      })}
      <div className="flex justify-between border-t border-border pt-2 text-sm font-medium"><span>Score</span><span className="tabular">{v.priority_score ?? '—'} → {v.priority?.toUpperCase() ?? '—'}</span></div>
    </div>
  );
}

// ---- Inline action panels --------------------------------------------------------------------------------

export function RetestPanel({ v, open, onOpenChange, mode }: { v: VulnRow; open: boolean; onOpenChange: (o: boolean) => void; mode: 'request' | 'record' }) {
  const [note, setNote] = useState('');
  const [result, setResult] = useState<'passed' | 'failed'>('passed');
  const [close, setClose] = useState(false);
  useEffect(() => { if (open) { setNote(''); setResult('passed'); setClose(false); } }, [open]);
  const req = useAction(`/vulns/${v.id}/request-retest`, { invalidate: ['vulnerabilities'], success: 'Retest requested', onSuccess: () => onOpenChange(false) });
  const rec = useAction(`/vulns/${v.id}/retest-result`, { invalidate: ['vulnerabilities', 'vulnerability_assets', 'tasks'], success: 'Retest result recorded', onSuccess: () => onOpenChange(false) });
  if (mode === 'request') {
    return (
      <ActionPanel open={open} onOpenChange={onOpenChange} title={`Request retest of ${v.ref}`} description="The owner is notified. A retest must use a passive or approved method — never an unapproved active scan."
        onSubmit={() => req.mutate({ note })} pending={req.isPending} submitLabel="Request retest">
        <Field label="Instructions" htmlFor="rt-note"><Textarea id="rt-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Verify firmware revision via vendor tool after the November window" /></Field>
      </ActionPanel>
    );
  }
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title={`Record retest result for ${v.ref}`} description="Closing a finding as remediated requires retest evidence."
      onSubmit={() => rec.mutate({ result, evidence: note, closeAsRemediated: close })} pending={rec.isPending} disabled={note.trim().length < 10} submitLabel={close ? 'Record & close as remediated' : 'Record result'}>
      <Field label="Result" htmlFor="rt-res"><EnumSelect id="rt-res" value={result} onChange={(x) => { setResult((x as any) ?? 'passed'); if (x !== 'passed') setClose(false); }} options={[{ value: 'passed', label: 'Passed — no longer vulnerable' }, { value: 'failed', label: 'Failed — still vulnerable' }]} /></Field>
      <Field label="Retest evidence (required)" htmlFor="rt-ev" help="Method, date, tool/version observed and who verified. Attach files in the Evidence tab."><Textarea id="rt-ev" rows={4} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <label className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">
        Close the finding as remediated
        <Switch checked={close} disabled={result !== 'passed'} onCheckedChange={setClose} aria-label="Close the finding as remediated" />
      </label>
    </ActionPanel>
  );
}

export function MitigatePanel({ v, open, onOpenChange }: { v: VulnRow; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [controls, setControls] = useState('');
  useEffect(() => { if (open) setControls(v.compensating_controls ?? ''); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = useAction(`/vulns/${v.id}/mitigate`, { invalidate: ['vulnerabilities', 'vulnerability_assets'], success: 'Marked mitigated', onSuccess: () => onOpenChange(false) });
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title={`Mark ${v.ref} mitigated`} description="Mitigated means compensating controls are in place and verified; the vulnerability itself still exists and remains tracked."
      onSubmit={() => act.mutate({ compensating_controls: controls })} pending={act.isPending} disabled={controls.trim().length < 10} submitLabel="Mark mitigated">
      <Field label="Compensating controls in place (required)" htmlFor="mit-c" help="e.g. firewall allow-list restricting the vulnerable service, service disabled, monitoring rule.">
        <Textarea id="mit-c" rows={4} value={controls} onChange={(e) => setControls(e.target.value)} />
      </Field>
    </ActionPanel>
  );
}
