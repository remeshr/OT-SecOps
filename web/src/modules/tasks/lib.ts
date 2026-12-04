import { humanize } from '@/lib/format';

export interface TaskLink { type: string; id: string; label?: string | null }
export interface TaskRow {
  id: string; ref: string; title: string; description?: string; type: string; priority: string; status: string; owner_id?: string; owner_name?: string;
  site_id?: string; site_name?: string; due_date?: string; scheduled_for?: string; overdue?: boolean; checklist?: { id: string; text: string; done: boolean }[];
  checklist_total?: number; checklist_done?: number; dependencies?: string[]; links?: TaskLink[]; completion_evidence?: string; requires_retest?: boolean;
  created_by_name?: string; completed_at?: string; created_at: string; updated_at: string;
}

export const TASK_STATUSES = ['todo', 'in_progress', 'blocked', 'in_review', 'done', 'cancelled'] as const;
export const TASK_TYPES = ['general', 'remediation', 'mitigation', 'change', 'review', 'corrective_action', 'evidence_request', 'restore_test', 'recertification', 'investigation'];
export const STATUS_LABEL: Record<string, string> = { todo: 'To do', in_progress: 'In progress', blocked: 'Blocked', in_review: 'In review', done: 'Done', cancelled: 'Cancelled' };

/** Route for a linked record. Unknown types return undefined (rendered as plain text). */
export function linkHref(l: TaskLink): string | undefined {
  switch (l.type) {
    case 'asset': return `/assets/${l.id}`;
    case 'vulnerability': return `/vulnerabilities/${l.id}`;
    case 'risk': return `/risks/${l.id}`;
    case 'incident': return `/incidents/${l.id}`;
    case 'patch': return `/patches/${l.id}`;
    case 'change_request': return `/tasks/changes/${l.id}`;
    case 'audit_finding': return `/compliance/findings/${l.id}`;
    case 'control': return `/compliance/controls/${l.id}`;
    case 'backup': return `/backups/status/${l.id}`;
    case 'policy': return `/compliance/policies/${l.id}`;
    case 'audit': return `/compliance/audits/${l.id}`;
    case 'deployment': return `/patches/deployments/${l.id}`;
    case 'alert': return `/threats/alerts/${l.id}`;
    default: return undefined;
  }
}
export const linkTypeLabel = (t: string) => ({ audit_finding: 'Audit finding', change_request: 'Change request' } as Record<string, string>)[t] ?? humanize(t);

/** Route for the subject of an approval. */
export function subjectHref(subjectType: string, subjectId: string): string | undefined {
  switch (subjectType) {
    case 'change_request': case 'config_restore': return `/tasks/changes/${subjectId}`;
    case 'deployment': return `/patches/deployments/${subjectId}`;
    case 'assessment_job': return `/vulnerabilities/assessments/${subjectId}`;
    case 'vuln_exception': return '/vulnerabilities/exceptions';
    case 'risk_acceptance': return `/risks/${subjectId}`;
    case 'access_request': return '/access/requests';
    case 'response_action': return '/incidents/approvals';
    case 'detection_rule': return `/threats/rules/${subjectId}`;
    case 'policy': return `/compliance/policies/${subjectId}`;
    case 'audit_closure': return '/compliance/findings';
    case 'ai_action': return '/ai';
    default: return undefined;
  }
}
export const SUBJECT_LABEL: Record<string, string> = {
  change_request: 'Change request', deployment: 'Patch deployment', assessment_job: 'Active assessment', vuln_exception: 'Vulnerability exception',
  risk_acceptance: 'Risk acceptance', access_request: 'Access request', response_action: 'Response action', config_restore: 'Configuration restore',
  detection_rule: 'Detection rule', ai_action: 'AI-proposed action', policy: 'Policy approval', audit_closure: 'Finding closure',
};

export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
