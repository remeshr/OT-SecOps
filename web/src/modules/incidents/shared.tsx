import { Check } from 'lucide-react';
import { humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Pill, StatusBadge } from '@/components/app/status';
import type { FormField } from '@/components/app/record-form';

export const INCIDENT_STAGES = ['open', 'triage', 'investigating', 'containment', 'eradication', 'recovery', 'closed'] as const;
export const INCIDENT_FLOW: Record<string, string[]> = {
  open: ['triage', 'investigating'], triage: ['investigating', 'open'], investigating: ['containment', 'triage'],
  containment: ['eradication', 'investigating'], eradication: ['recovery', 'containment'], recovery: ['closed', 'eradication'], closed: ['recovery'],
};
export const isBackward = (from: string, to: string) => INCIDENT_STAGES.indexOf(to as any) < INCIDENT_STAGES.indexOf(from as any);

export interface IncidentRow {
  id: string; ref: string; title: string; summary?: string; severity: string; status: string; category?: string; owner_id?: string; owner_name?: string;
  site_id?: string; site_name?: string; site_ids: string[]; operational_impact: string; safety_impact: string; impact_notes?: string; playbook_id?: string;
  playbook_name?: string; escalation_contacts: Contact[]; recovery_milestones: Milestone[]; lessons_learned?: string; closure_review?: string;
  detected_at: string; contained_at?: string; closed_at?: string; asset_count: number; alert_count: number; pending_actions: number; updated_at: string; created_at: string;
}
export interface Contact { name: string; role?: string | null; organisation?: string | null; phone?: string | null; email?: string | null; notifiedAt?: string | null }
export interface Milestone { id: string; title: string; ownerId?: string | null; ownerName?: string | null; due?: string | null; status: string; completedAt?: string | null; note?: string; overdue?: boolean }

export interface ActionRow {
  id: string; ref: string; incident_id: string; incident_ref: string; incident_title: string; incident_status: string; severity: string; site_id?: string; site_name?: string;
  title: string; action_type: string; affects_production: boolean; scope?: string; asset_ids: string[]; asset_count: number; asset_names?: string; operational_impact?: string;
  safety_review: string; approval_id?: string; approval_ref?: string; approval_status?: string; approval_stage?: string; status: string;
  executed_at?: string; executed_by_name?: string; execution_notes?: string; verification?: string; verified_at?: string; verified_by_name?: string; created_by_name?: string; created_at: string; updated_at: string;
}

export const INCIDENT_FORM: FormField[] = [
  { key: 'title', required: true, wide: true },
  { key: 'severity', required: true },
  { key: 'category', placeholder: 'e.g. Unauthorised remote access' },
  { key: 'detected_at', required: true },
  { key: 'owner_id', label: 'Incident owner', permission: 'incidents:write' },
  { key: 'site_id', label: 'Primary site', refFilters: { kind: ['site'] } },
  { key: 'site_ids', label: 'Affected sites', kind: 'multiref', resource: 'sites', refFilters: { kind: ['site'] } },
  { key: 'operational_impact' },
  { key: 'safety_impact' },
  { key: 'impact_notes', wide: true },
  { key: 'summary', wide: true },
];

export const ACTION_FORM: FormField[] = [
  { key: 'title', required: true, wide: true, placeholder: 'e.g. Isolate EWS-02 from the control network' },
  { key: 'action_type', required: true },
  { key: 'affects_production', label: 'Affects production (requires operational safety review)' },
  { key: 'asset_ids', label: 'Affected assets', kind: 'multiref', resource: 'assets', wide: true },
  { key: 'scope', kind: 'textarea', required: true, wide: true, help: 'Exactly what will change, on which systems, by whom and for how long. Approval is bound to this scope.' },
  { key: 'operational_impact', kind: 'textarea', wide: true, help: 'Expected effect on the process, operators and safety functions. Required for production-affecting actions.' },
];

/** Horizontal workflow stepper for the incident lifecycle. */
export function StageStepper({ status }: { status: string }) {
  const idx = INCIDENT_STAGES.indexOf(status as any);
  return (
    <ol className="flex items-center gap-1 overflow-x-auto pb-1" aria-label="Incident lifecycle">
      {INCIDENT_STAGES.map((s, i) => {
        const done = i < idx || status === 'closed';
        const current = i === idx;
        return (
          <li key={s} className="flex items-center gap-1 shrink-0" aria-current={current ? 'step' : undefined}>
            <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 h-7 text-xs font-medium',
              current ? 'border-primary bg-primary text-primary-foreground' : done ? 'border-success/30 bg-success-soft text-success' : 'border-border text-muted-foreground')}>
              {done && !current ? <Check className="size-3" aria-hidden /> : <span aria-hidden className="tabular">{i + 1}</span>}
              {humanize(s)}
              <span className="sr-only">{current ? ' (current stage)' : done ? ' (completed)' : ''}</span>
            </span>
            {i < INCIDENT_STAGES.length - 1 && <span aria-hidden className={cn('h-px w-4', done ? 'bg-success/40' : 'bg-border')} />}
          </li>
        );
      })}
    </ol>
  );
}

export function ImpactBadge({ kind, value }: { kind: 'operational' | 'safety'; value: string }) {
  if (value === 'unknown') return <Pill tone="neutral">{kind === 'safety' ? 'Safety impact unknown' : 'Operational impact unknown'}</Pill>;
  if (kind === 'safety') return <StatusBadge value={value} label={`Safety: ${humanize(value)}`} tone={value === 'none' ? 'good' : value === 'potential' ? 'warn' : 'bad'} />;
  return <StatusBadge value={value} label={`Operations: ${humanize(value)}`} tone={value === 'none' ? 'good' : value === 'degraded' ? 'warn' : 'bad'} />;
}

export const ACTION_STATUS_HELP: Record<string, string> = {
  proposed: 'Proposed — submit for authorisation',
  pending_approval: 'Awaiting authorisation',
  approved: 'Approved — execute manually, then record execution',
  rejected: 'Rejected — revise and resubmit, or cancel',
  executed_manually: 'Executed manually — awaiting verification',
  verified: 'Executed and verified',
  cancelled: 'Cancelled',
};
