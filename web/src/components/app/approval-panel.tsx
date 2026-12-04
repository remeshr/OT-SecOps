import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Circle, Clock, ShieldCheck, UserRoundCog, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { errorMessage, get, post } from '@/lib/api';
import { fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Panel, Timeline } from '@/components/app/record-detail';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { InlinePanel } from '@/components/app/form-page';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { EnumSelect } from './pickers';

export interface Approval {
  id: string; ref: string; title: string; summary?: string; status: string; subject_type: string; subject_id: string; subject_ref?: string;
  stages: { key: string; name: string; permission: string; role?: string; status: string; decidedByName?: string; decidedAt?: string; comment?: string; delegatedTo?: string }[];
  current_stage: number; requested_by: string; requested_by_name?: string; expires_at?: string; created_at: string; payload_hash: string; payload: any;
  events: { id: string; action: string; actor_name?: string; comment?: string; at: string; stage: number; payload_hash?: string }[];
  canDecide: boolean;
}

export function useApproval(id?: string | null) {
  return useQuery({ queryKey: ['approval', id], queryFn: () => get<Approval>(`/approvals/${id}`), enabled: !!id });
}

/** Multi-stage approval with separation of duties, delegation, rejection reasons and immutable history. */
export function ApprovalPanel({ approvalId, onDecided, compact }: { approvalId: string; onDecided?: () => void; compact?: boolean }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const ap = useApproval(approvalId);
  const [dialog, setDialog] = useState<null | 'approve' | 'reject' | 'delegate'>(null);
  const [comment, setComment] = useState('');
  const [delegate, setDelegate] = useState<string | null>(null);
  const delegates = useQuery({ queryKey: ['approval', approvalId, 'delegates'], queryFn: () => get<{ id: string; name: string; role_name: string }[]>(`/approvals/${approvalId}/eligible-delegates`), enabled: dialog === 'delegate' });
  const decide = useMutation({
    mutationFn: () => post(`/approvals/${approvalId}/decide`, { action: dialog, comment: comment || undefined, delegateTo: delegate || undefined }),
    onSuccess: () => {
      toast.success(dialog === 'approve' ? 'Approval recorded' : dialog === 'reject' ? 'Rejected with reason' : 'Delegated');
      setDialog(null); setComment(''); setDelegate(null);
      qc.invalidateQueries({ queryKey: ['approval', approvalId] });
      qc.invalidateQueries({ queryKey: ['r'] });
      qc.invalidateQueries({ queryKey: ['badges'] });
      onDecided?.();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const withdraw = useMutation({
    mutationFn: () => post(`/approvals/${approvalId}/withdraw`),
    onSuccess: () => { toast.success('Request withdrawn'); qc.invalidateQueries({ queryKey: ['approval', approvalId] }); qc.invalidateQueries({ queryKey: ['r'] }); onDecided?.(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (ap.isLoading) return <Panel title="Approval"><p className="text-sm text-muted-foreground">Loading…</p></Panel>;
  if (!ap.data) return <Panel title="Approval"><p className="text-sm text-muted-foreground">Approval not available.</p></Panel>;
  const a = ap.data;
  const expired = a.expires_at && new Date(a.expires_at) < new Date();
  return (
    <Panel title={<span className="inline-flex items-center gap-2"><ShieldCheck className="size-4 text-primary" />Approval {a.ref}</span>} actions={<StatusBadge value={a.status} />}>
      <div className="flex flex-col gap-4">
        <ol className="flex flex-col gap-2" aria-label="Approval stages">
          {a.stages.map((s, i) => {
            const current = a.status === 'pending' && i === a.current_stage;
            const Icon = s.status === 'approved' ? CheckCircle2 : s.status === 'rejected' ? XCircle : current ? Clock : Circle;
            return (
              <li key={s.key} className={cn('flex items-start gap-3 rounded-lg border px-3 py-2.5', current ? 'border-primary/40 bg-primary/5' : 'border-border')}>
                <Icon className={cn('size-4 mt-0.5 shrink-0', s.status === 'approved' ? 'text-success' : s.status === 'rejected' ? 'text-danger' : current ? 'text-primary' : 'text-muted-foreground')} aria-hidden />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium">Stage {i + 1}: {s.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {s.status === 'pending' ? (current ? `Awaiting a holder of ${s.permission}${s.role ? ` (${humanize(s.role)})` : ''}${s.delegatedTo ? ' · delegated' : ''}` : 'Not started')
                      : `${humanize(s.status)} by ${s.decidedByName ?? 'unknown'} · ${fmtDateTime(s.decidedAt)}`}
                  </div>
                  {s.comment && <p className="text-xs mt-1 italic text-secondary-foreground">“{s.comment}”</p>}
                </div>
              </li>
            );
          })}
        </ol>
        {a.status === 'pending' && (
          <div className="text-xs text-muted-foreground">
            Requested by {a.requested_by_name ?? 'unknown'} {fmtRelative(a.created_at)} · {expired ? 'Expired' : `expires ${fmtRelative(a.expires_at)}`}.
            Approval is bound to plan fingerprint <span className="font-mono">{a.payload_hash.slice(0, 12)}</span>; any material change invalidates it.
          </div>
        )}
        {a.status === 'pending' && (
          <div className="flex flex-wrap gap-2">
            {a.canDecide ? (
              <>
                <Button size="sm" onClick={() => setDialog('approve')}><CheckCircle2 className="size-3.5" />Approve stage</Button>
                <Button size="sm" variant="outline" onClick={() => setDialog('reject')}><XCircle className="size-3.5" />Reject</Button>
                <Button size="sm" variant="ghost" onClick={() => setDialog('delegate')}><UserRoundCog className="size-3.5" />Delegate</Button>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">{a.requested_by === user?.id ? 'You requested this approval; separation of duties prevents you from approving it.' : 'You are not an eligible approver for the current stage.'}</p>
            )}
            {a.requested_by === user?.id && <Button size="sm" variant="ghost" onClick={() => withdraw.mutate()} disabled={withdraw.isPending}>Withdraw request</Button>}
          </div>
        )}
        <InlinePanel open={!!dialog} title={dialog === 'approve' ? 'Approve this stage' : dialog === 'reject' ? 'Reject request' : 'Delegate this stage'} description={a.title} onCancel={() => setDialog(null)}
          tone={dialog === 'reject' ? 'danger' : 'default'} onSubmit={() => decide.mutate()} busy={decide.isPending}
          disabled={(dialog === 'reject' && !comment.trim()) || (dialog === 'delegate' && !delegate)}
          submitLabel={dialog === 'approve' ? 'Approve' : dialog === 'reject' ? 'Reject' : 'Delegate'}>
          <div className="flex flex-col gap-3">
            {dialog === 'delegate' && (
              <div className="flex flex-col gap-1.5">
                <Label>Delegate to</Label>
                <EnumSelect value={delegate} onChange={setDelegate} options={(delegates.data ?? []).map((d) => ({ value: d.id, label: `${d.name} · ${d.role_name}` }))} placeholder={delegates.isLoading ? 'Loading eligible approvers…' : 'Choose an eligible approver'} />
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="approval-comment">{dialog === 'reject' ? 'Reason for rejection (required)' : 'Comment (optional)'}</Label>
              <Textarea id="approval-comment" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
            </div>
          </div>
        </InlinePanel>
        {!compact && a.events?.length > 0 && (
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Immutable history</h4>
            <Timeline items={a.events.map((e) => ({ id: e.id, at: e.at, title: `${humanize(e.action)}${e.actor_name ? ` — ${e.actor_name}` : ''}`, detail: e.comment, tone: e.action === 'approved' ? 'good' : ['rejected', 'invalidated', 'expired'].includes(e.action) ? 'bad' : 'neutral' }))} />
          </div>
        )}
      </div>
    </Panel>
  );
}
