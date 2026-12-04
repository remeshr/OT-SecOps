import type { ReactNode } from 'react';
import { AlertOctagon, AlertTriangle, CheckCircle2, CircleDashed, CircleHelp, FlaskConical, Info, MinusCircle, Plug, ShieldAlert, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { humanize } from '@/lib/format';

export type Tone = 'good' | 'bad' | 'warn' | 'info' | 'neutral' | 'brand';

const TONE_CLASS: Record<Tone, string> = {
  good: 'bg-success-soft text-success border-success/25',
  bad: 'bg-danger-soft text-danger border-danger/25',
  warn: 'bg-warning-soft text-warning border-warning/25',
  info: 'bg-info-soft text-info border-info/25',
  neutral: 'bg-neutral-soft text-neutral border-border',
  brand: 'bg-primary/10 text-primary border-primary/20',
};
const TONE_ICON: Record<Tone, ReactNode> = {
  good: <CheckCircle2 aria-hidden />, bad: <XCircle aria-hidden />, warn: <AlertTriangle aria-hidden />, info: <Info aria-hidden />,
  neutral: <CircleDashed aria-hidden />, brand: <Info aria-hidden />,
};

/** Status vocabulary → tone. Unknown / missing values are neutral, never "good". */
const GOOD = new Set(['active', 'approved', 'completed', 'closed', 'compliant', 'connected', 'current', 'done', 'effective', 'implemented', 'online',
  'passed', 'remediated', 'resolved', 'succeeded', 'verified', 'validated', 'accepted', 'authorised', 'enforced', 'enabled', 'compatible', 'installed',
  'supported', 'full', 'normal', 'managed', 'success', 'sent', 'qualified', 'yes', 'manual_confirmed', 'executed_manually', 'retain', 'operational', 'mitigated', 'true_positive_closed', 'deployed', 'applicable']);
const BAD = new Set(['failed', 'error', 'drifted', 'rejected', 'ineffective', 'offline', 'missing', 'unauthorised', 'unsupported', 'critical_missing',
  'end_of_life', 'expired', 'incompatible', 'unapproved', 'disabled_account', 'revoked', 'overdue', 'full_outage', 'actual', 'flagged', 'terminated',
  'not_implemented', 'none', 'unencrypted', 'failure', 'denied', 'known_exploited', 'no', 'invalidated', 'rolled_back', 'revoke', 'blocked', 'unidentified']);
const WARN = new Set(['open', 'pending', 'stale', 'degraded', 'in_progress', 'partial', 'partially_implemented', 'partially_effective', 'needs_validation',
  'suspected', 'unreviewed', 'behind', 'end_of_support', 'not_tested', 'in_testing', 'testing', 'pending_approval', 'awaiting_approval', 'submitted',
  'investigating', 'escalated', 'new', 'triage', 'containment', 'eradication', 'recovery', 'acknowledged', 'dormant', 'pending_revocation', 'in_review',
  'compatible_with_conditions', 'passed_with_issues', 'partial_outage', 'degraded_service', 'potential', 'under_review', 'unmanaged', 'extended',
  'risk_accepted', 'exception', 'suppressed', 'poc_available', 'needs_review', 'outdated', 'available', 'action_planned', 'pending_verification', 'expiring',
  'paused', 'updating', 'modify', 'planned', 'to_be_determined', 'in_remediation', 'triaged', 'treatment_in_progress', 'identified', 'scheduled_overdue']);
const INFO = new Set(['running', 'queued', 'scheduled', 'draft', 'proposed', 'planned', 'fieldwork', 'reporting', 'commissioning', 'deploying', 'implementing', 'importing', 'validating', 'ready']);

export function toneFor(value: unknown): Tone {
  const v = String(value ?? '').toLowerCase();
  if (!v || v === 'unknown' || v === 'not_applicable' || v === 'null') return 'neutral';
  if (GOOD.has(v)) return 'good';
  if (BAD.has(v)) return 'bad';
  if (INFO.has(v)) return 'info';
  if (WARN.has(v)) return 'warn';
  return 'neutral';
}

export function Pill({ tone = 'neutral', children, icon = true, className, title }: { tone?: Tone; children: ReactNode; icon?: boolean | ReactNode; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={cn('inline-flex items-center gap-1 rounded-md border px-1.5 h-5.5 text-[0.71875rem] font-medium whitespace-nowrap [&_svg]:size-3 [&_svg]:shrink-0', TONE_CLASS[tone], className)}
    >
      {icon === true ? TONE_ICON[tone] : icon || null}
      {children}
    </span>
  );
}

export function StatusBadge({ value, label, tone, className }: { value: unknown; label?: string; tone?: Tone; className?: string }) {
  if (value === null || value === undefined || value === '') return <Pill tone="neutral" icon={<CircleHelp aria-hidden />} className={className}>Unknown</Pill>;
  return <Pill tone={tone ?? toneFor(value)} className={className}>{label ?? humanize(value)}</Pill>;
}

const SEV: Record<string, { cls: string; label: string; rank: number }> = {
  critical: { cls: 'text-sev-critical bg-danger-soft border-sev-critical/30', label: 'Critical', rank: 5 },
  high: { cls: 'text-sev-high bg-[color-mix(in_oklab,var(--sev-high)_12%,transparent)] border-sev-high/30', label: 'High', rank: 4 },
  medium: { cls: 'text-sev-medium bg-warning-soft border-sev-medium/30', label: 'Medium', rank: 3 },
  low: { cls: 'text-sev-low bg-success-soft border-sev-low/30', label: 'Low', rank: 2 },
  info: { cls: 'text-sev-info bg-neutral-soft border-border', label: 'Info', rank: 1 },
  observation: { cls: 'text-sev-info bg-neutral-soft border-border', label: 'Observation', rank: 1 },
  p1: { cls: 'text-sev-critical bg-danger-soft border-sev-critical/30', label: 'P1', rank: 5 },
  p2: { cls: 'text-sev-high bg-[color-mix(in_oklab,var(--sev-high)_12%,transparent)] border-sev-high/30', label: 'P2', rank: 4 },
  p3: { cls: 'text-sev-medium bg-warning-soft border-sev-medium/30', label: 'P3', rank: 3 },
  p4: { cls: 'text-sev-low bg-success-soft border-sev-low/30', label: 'P4', rank: 2 },
};

/** Severity / criticality / priority with a shape indicator and text (never colour alone). */
export function SeverityBadge({ value, prefix, className }: { value: unknown; prefix?: string; className?: string }) {
  const v = String(value ?? '').toLowerCase();
  const s = SEV[v];
  if (!s) return <Pill tone="neutral" icon={<CircleHelp aria-hidden />} className={className}>{prefix ? `${prefix}: ` : ''}Unknown</Pill>;
  const bars = Math.max(1, s.rank - 1);
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-md border px-1.5 h-5.5 text-[0.71875rem] font-semibold whitespace-nowrap', s.cls, className)}>
      <span aria-hidden className="inline-flex items-end gap-px h-2.5">
        {[1, 2, 3, 4].map((b) => <span key={b} className={cn('w-[3px] rounded-[1px] bg-current', b > bars && 'opacity-20')} style={{ height: `${b * 25}%` }} />)}
      </span>
      {prefix ? `${prefix}: ` : ''}{s.label}
    </span>
  );
}
export const severityRank = (v: unknown) => SEV[String(v ?? '').toLowerCase()]?.rank ?? 0;

export function BoolBadge({ value, yes = 'Yes', no = 'No', invert }: { value: unknown; yes?: string; no?: string; invert?: boolean }) {
  if (value === null || value === undefined) return <Pill tone="neutral" icon={<CircleHelp aria-hidden />}>Unknown</Pill>;
  const good = invert ? !value : !!value;
  return <Pill tone={good ? 'good' : 'neutral'} icon={value ? <CheckCircle2 aria-hidden /> : <MinusCircle aria-hidden />}>{value ? yes : no}</Pill>;
}

export function SafetyBadge({ value }: { value: unknown }) {
  if (!value) return null;
  return <Pill tone="bad" icon={<ShieldAlert aria-hidden />} title="Safety-relevant asset: changes require safety review">Safety</Pill>;
}

export function DemoBadge({ className, label = 'Demo data' }: { className?: string; label?: string }) {
  return <Pill tone="warn" icon={<FlaskConical aria-hidden />} className={className} title="Synthetic demonstration data — no real systems are affected">{label}</Pill>;
}
export function SimulatedBadge({ className }: { className?: string }) {
  return <Pill tone="warn" icon={<FlaskConical aria-hidden />} className={className} title="Simulated in demo mode. No command was sent to any OT system.">Simulated</Pill>;
}
export function UnsupportedBadge({ label = 'Not supported', reason }: { label?: string; reason?: string }) {
  return <Pill tone="neutral" icon={<AlertOctagon aria-hidden />} title={reason}>{label}</Pill>;
}

const CAPS: Record<string, string> = { read_only: 'Read Only', monitoring: 'Monitoring', ticketing: 'Ticketing', approved_actions: 'Approved Actions' };
export function CapabilityBadge({ value }: { value: string }) {
  return <Pill tone={value === 'approved_actions' ? 'warn' : 'brand'} icon={<Plug aria-hidden />}>{CAPS[value] ?? humanize(value)}</Pill>;
}

export function Tags({ values, max = 3 }: { values?: string[] | null; max?: number }) {
  if (!values?.length) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {values.slice(0, max).map((t) => <span key={t} className="rounded border border-border bg-secondary px-1.5 text-[0.6875rem] leading-5 text-secondary-foreground">{t}</span>)}
      {values.length > max && <span className="text-[0.6875rem] text-muted-foreground">+{values.length - max}</span>}
    </span>
  );
}

export function ScoreBar({ value, max = 100, tone }: { value: number | null | undefined; max?: number; tone?: Tone }) {
  if (value === null || value === undefined) return <span className="text-muted-foreground text-xs">No data</span>;
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  const t = tone ?? (pct >= 75 ? 'good' : pct >= 50 ? 'warn' : 'bad');
  const bar = { good: 'bg-success', bad: 'bg-danger', warn: 'bg-warning', info: 'bg-info', neutral: 'bg-neutral', brand: 'bg-primary' }[t];
  return (
    <span className="inline-flex items-center gap-2 min-w-24" role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
      <span className="h-1.5 flex-1 rounded-full bg-accent overflow-hidden"><span className={cn('block h-full rounded-full', bar)} style={{ width: `${pct}%` }} /></span>
      <span className="text-xs tabular text-foreground w-9 text-right">{Math.round(value)}{max === 100 ? '%' : ''}</span>
    </span>
  );
}
