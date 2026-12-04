import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { post } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate } from '@/hooks/use-resource';
import { EnumSelect, UserSelect } from '@/components/app/pickers';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, DialogField } from '@/modules/assets/asset-actions';

export interface FlowRow {
  id: string; ref: string; src_asset_id?: string | null; dst_asset_id?: string | null; src_name?: string | null; dst_name?: string | null; src_ip: string; dst_ip: string;
  protocol: string; port?: number | null; transport: string; direction: string; site_name?: string; site_id?: string; conduit_id?: string | null; conduit_name?: string | null;
  src_zone_name?: string | null; dst_zone_name?: string | null; first_seen: string; last_seen: string; bytes_total?: number | null; packets_total?: number | null; sessions_24h?: number | null;
  approval_status: string; in_baseline: boolean; unusual: boolean; unusual_reason?: string | null; origin: string; max_criticality: string;
}

/** Escalate flows to the SOC (alert) or to an owner (task). The server marks the flows as escalated. */
export function EscalatePanel({ ids, onClose, onDone }: { ids: string[] | null; onClose: () => void; onDone?: () => void }) {
  const { can } = useAuth();
  const invalidate = useInvalidate();
  const navigate = useNavigate();
  const [target, setTarget] = useState<'alert' | 'task'>('alert');
  const [note, setNote] = useState('');
  const [sev, setSev] = useState<string | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  useEffect(() => { if (ids) { setTarget(can('threats:read') ? 'alert' : 'task'); setNote(''); setSev(null); setOwner(null); } }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  const options = [
    ...(can('threats:read') ? [{ value: 'alert', label: 'Create a SOC alert (Threat Monitoring)' }] : []),
    ...(can('tasks:write') ? [{ value: 'task', label: 'Create an investigation task' }] : []),
  ];
  return (
    <ActionPanel open={!!ids} onOpenChange={(o) => !o && onClose()} title={`Escalate ${ids?.length ?? 0} flow(s)`} submitLabel="Escalate" disabled={note.trim().length < 5 || !options.length}
      description="Escalation records why the communication needs attention and hands it to the SOC or an owner. The flows are marked as escalated. No traffic is blocked — blocking requires an approved change through your network team."
      onSubmit={async () => {
        const res = await post<{ created: { type: string; ref: string; link: string } }>('/network/flows/escalate', { ids, target, note: note.trim(), severity: sev ?? undefined, owner_id: owner ?? undefined });
        invalidate('network_flows', 'alerts', 'tasks');
        toast.success(`${res.created.type === 'alert' ? 'Alert' : 'Task'} ${res.created.ref} created`, { action: { label: 'Open', onClick: () => navigate(res.created.link) } });
        onDone?.();
      }}>
      {!options.length && <p className="text-sm text-danger">You need access to Threat Monitoring or write access to Tasks to escalate.</p>}
      <DialogField label="Escalate to" htmlFor="esc-target"><EnumSelect id="esc-target" value={target} onChange={(v) => setTarget((v as any) ?? 'alert')} options={options} /></DialogField>
      <DialogField label="Severity" htmlFor="esc-sev" help="Defaults from the highest criticality of the assets involved.">
        <EnumSelect id="esc-sev" value={sev} onChange={setSev} options={['critical', 'high', 'medium', 'low']} allowEmpty placeholder="Automatic" />
      </DialogField>
      {target === 'task' && <DialogField label="Owner" htmlFor="esc-owner"><UserSelect id="esc-owner" value={owner} onChange={(v) => setOwner(v)} /></DialogField>}
      <DialogField label="Why is this being escalated?" htmlFor="esc-note" required><Textarea id="esc-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. RDP from the enterprise network directly into the supervisory zone, not covered by any conduit" /></DialogField>
    </ActionPanel>
  );
}
