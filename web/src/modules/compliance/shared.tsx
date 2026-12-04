import { useQuery } from '@tanstack/react-query';
import { BadgeInfo, Scale } from 'lucide-react';
import { get } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { FormField } from '@/components/app/record-form';

export interface ComplianceSummary {
  controls: Record<string, number>; evidence: Record<string, number>; findings: Record<string, number>; policies: Record<string, number>;
  upcomingAudits: any[];
}
export function useComplianceSummary() {
  return useQuery({ queryKey: ['r', 'controls', 'compliance-summary'], queryFn: () => get<ComplianceSummary>('/compliance/summary') });
}

/**
 * Applicable controls split into separate segments: effective / partially effective / ineffective (assessed) and not assessed.
 * Unassessed is never folded into a percentage of "compliance".
 */
export function AssessmentBar({ effective = 0, partial = 0, ineffective = 0, unassessed = 0, className, label }: {
  effective?: number; partial?: number; ineffective?: number; unassessed?: number; className?: string; label?: string;
}) {
  const total = effective + partial + ineffective + unassessed;
  const seg = (n: number) => `${total ? (n / total) * 100 : 0}%`;
  const assessed = effective + partial + ineffective;
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-accent" role="img"
        aria-label={`${label ? `${label}: ` : ''}${assessed} of ${total} applicable controls assessed — ${effective} effective, ${partial} partially effective, ${ineffective} ineffective, ${unassessed} not assessed`}>
        <span className="bg-success" style={{ width: seg(effective) }} />
        <span className="bg-warning" style={{ width: seg(partial) }} />
        <span className="bg-danger" style={{ width: seg(ineffective) }} />
        <span className="bg-[repeating-linear-gradient(135deg,var(--border)_0_4px,transparent_4px_8px)]" style={{ width: seg(unassessed) }} />
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[0.6875rem] text-muted-foreground">
        <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-success" />{effective} effective</span>
        <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-warning" />{partial} partial</span>
        <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-danger" />{ineffective} ineffective</span>
        <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm border border-border bg-[repeating-linear-gradient(135deg,var(--border)_0_2px,transparent_2px_4px)]" />{unassessed} not assessed</span>
      </div>
    </div>
  );
}

/** Simple assessed vs not-assessed split (when effectiveness breakdown is not available). */
export function CoverageSplit({ assessed, applicable, implemented }: { assessed: number; applicable: number; implemented?: number }) {
  const pct = (n: number) => (applicable ? (n / applicable) * 100 : 0);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between text-xs"><span className="text-muted-foreground">Assessed</span><span className="tabular">{assessed} / {applicable}</span></div>
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-accent" role="img" aria-label={`${assessed} assessed, ${applicable - assessed} not assessed of ${applicable} applicable controls`}>
        <span className="bg-primary" style={{ width: `${pct(assessed)}%` }} />
        <span className="bg-[repeating-linear-gradient(135deg,var(--border)_0_4px,transparent_4px_8px)]" style={{ width: `${100 - pct(assessed)}%` }} />
      </div>
      {implemented !== undefined && (
        <>
          <div className="flex justify-between text-xs"><span className="text-muted-foreground">Implemented (self-reported)</span><span className="tabular">{implemented} / {applicable}</span></div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-accent" role="img" aria-label={`${implemented} of ${applicable} implemented`}><span className="block h-full bg-success/80" style={{ width: `${pct(implemented)}%` }} /></div>
        </>
      )}
    </div>
  );
}

export function NotCertificationNote({ className }: { className?: string }) {
  return (
    <p role="note" className={cn('flex items-start gap-1.5 text-xs text-muted-foreground', className)}>
      <Scale className="size-3.5 shrink-0 mt-px" aria-hidden />
      <span><span className="font-medium text-foreground">Coverage is not certification.</span> Assessment results and percentages here describe self-assessed control status; only an accredited body can certify conformance.</span>
    </p>
  );
}

export function LicenceNote({ source, note }: { source?: string; note?: string | null }) {
  const text = source === 'licensed' ? 'Licensed framework content. Use and distribution are governed by your licence.'
    : source === 'summary_only' ? 'Summary-only mapping: control titles are paraphrased summaries; refer to the official standard for normative text.'
      : 'Organisation-defined framework content.';
  return (
    <div role="note" className="flex items-start gap-2 rounded-lg border border-info/25 bg-info-soft px-3 py-2 text-xs text-info">
      <BadgeInfo className="size-4 shrink-0" aria-hidden />
      <div><p>{text} Use licensed or authorised framework content only — do not paste copyrighted standard text without a licence.</p>{note && <p className="mt-1 opacity-90">{note}</p>}</div>
    </div>
  );
}

export const FRAMEWORK_FORM: FormField[] = [
  { key: 'name', required: true }, { key: 'version', required: true },
  { key: 'content_source', label: 'Content source', help: 'Licensed or summary-only content is labelled on every page.' },
  { key: 'status' },
  { key: 'license_note', label: 'Licence / attribution note', wide: true },
  { key: 'scope', wide: true },
  { key: 'description', wide: true },
];
export const CONTROL_FORM: FormField[] = [
  { key: 'framework_id', label: 'Framework', required: true },
  { key: 'control_id', label: 'Control identifier', required: true, placeholder: 'e.g. SR 1.1 or ORG-AC-01' },
  { key: 'title', required: true, wide: true },
  { key: 'domain' },
  { key: 'owner_id', label: 'Control owner' },
  { key: 'applicability' },
  { key: 'implementation_status', label: 'Implementation' },
  { key: 'applicability_reason', label: 'Applicability rationale', wide: true, help: 'Required when the control is not applicable.', hidden: (v) => v.applicability === 'applicable' },
  { key: 'next_review', label: 'Next review' },
  { key: 'description', wide: true, help: 'Your own summary or authorised text only.' },
];
