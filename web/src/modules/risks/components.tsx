import { CircleHelp, ShieldAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Pill } from '@/components/app/status';
import { type RiskModel, ratingFor, DEFAULT_MODEL } from './api';

const SCORE: Record<string, string> = {
  critical: 'text-sev-critical bg-danger-soft border-sev-critical/30',
  high: 'text-sev-high bg-[color-mix(in_oklab,var(--sev-high)_12%,transparent)] border-sev-high/30',
  medium: 'text-sev-medium bg-warning-soft border-sev-medium/30',
  low: 'text-sev-low bg-success-soft border-sev-low/30',
};

/** Score (likelihood × impact) with its rating word. Missing scores are "Not scored", never low. */
export function ScorePill({ score, l, i, model = DEFAULT_MODEL, className }: { score?: number | null; l?: number | null; i?: number | null; model?: RiskModel; className?: string }) {
  if (score === null || score === undefined) return <Pill tone="neutral" icon={<CircleHelp aria-hidden />} className={className}>Not scored</Pill>;
  const r = ratingFor(score, model)!;
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-md border px-1.5 h-5.5 text-[0.71875rem] font-semibold whitespace-nowrap', SCORE[r], className)}
      title={l && i ? `Likelihood ${l} × impact ${i} = ${score}` : undefined}>
      <span className="tabular">{score}</span><span className="font-medium capitalize">{r}</span>
    </span>
  );
}

/** 0–5 impact level as five segments plus the number (text, not colour alone). */
export function ImpactLevel({ value, label }: { value?: number | null; label?: string }) {
  if (value === null || value === undefined) return <span className="text-xs text-muted-foreground">Not assessed</span>;
  const tone = value >= 4 ? 'bg-danger' : value >= 3 ? 'bg-warning' : value >= 1 ? 'bg-primary/60' : 'bg-border';
  return (
    <span className="inline-flex items-center gap-1.5" aria-label={`${label ? `${label} ` : ''}impact ${value} of 5`}>
      <span aria-hidden className="inline-flex gap-0.5">{[1, 2, 3, 4, 5].map((n) => <span key={n} className={cn('h-2 w-2.5 rounded-[2px]', n <= value ? tone : 'bg-accent')} />)}</span>
      <span className="text-xs tabular">{value}/5</span>
    </span>
  );
}

export function SafetyReviewBadge({ value }: { value?: string | null }) {
  if (value === 'pending') return <Pill tone="warn" icon={<ShieldAlert aria-hidden />} title="Qualified engineering safety review required">Safety review pending</Pill>;
  if (value === 'completed') return <Pill tone="good">Safety reviewed</Pill>;
  if (value === 'not_required') return <Pill tone="neutral" icon={false}>Not required</Pill>;
  return <Pill tone="neutral" icon={<CircleHelp aria-hidden />}>Unknown</Pill>;
}

export function SafetyDisclaimer({ className }: { className?: string }) {
  return (
    <div role="note" className={cn('flex items-start gap-2.5 rounded-lg border border-warning/25 bg-warning-soft px-3 py-2.5 text-xs text-warning', className)}>
      <ShieldAlert className="size-4 shrink-0 mt-px" aria-hidden />
      <p><span className="font-semibold">Safety decisions require a qualified engineer.</span> AI suggestions and analyst ratings never replace an engineering safety
        decision. Risks with a safety impact at or above the configured threshold stay “safety review pending” until a qualified reviewer — who is not the risk owner — records the review.</p>
    </div>
  );
}

export const TREATMENTS = ['undecided', 'mitigate', 'accept', 'transfer', 'avoid'];
export const RISK_STATUSES = ['identified', 'open', 'treatment_in_progress', 'accepted', 'closed'];
export const RISK_CATEGORIES = ['Cyber-physical', 'Remote access', 'Supply chain', 'Legacy systems', 'Insider', 'Segmentation', 'Ransomware', 'Data integrity', 'Availability', 'Third party'];
