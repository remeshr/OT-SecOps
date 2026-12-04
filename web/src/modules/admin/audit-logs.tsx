import { Lock, ScrollText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fmtDateTime, humanize } from '@/lib/format';
import { Page } from '@/components/app/page';
import { FieldList } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Pill } from '@/components/app/status';

interface AuditRow { id: string; at: string; actor_id?: string; actor_label: string; action: string; target_type?: string; target_id?: string; target_label?: string; source: string; outcome: string; ip?: string; changes?: any }

const SOURCE_TONE: Record<string, 'brand' | 'info' | 'warn' | 'neutral'> = { ui: 'neutral', api: 'info', ai: 'brand', system: 'neutral', worker: 'neutral', integration: 'info' };

const COLUMNS: ColumnSpec<AuditRow>[] = [
  { key: 'at', label: 'Timestamp', kind: 'datetime', width: 170, sortable: true },
  { key: 'actor_label', label: 'Actor', kind: 'user', width: 180 },
  { key: 'action', label: 'Action', width: 220, render: (r) => <code className="text-xs">{r.action}</code> },
  { key: 'target_label', label: 'Target', width: 240, render: (r) => <span className="truncate">{r.target_label ?? (r.target_type ? humanize(r.target_type) : '—')}</span> },
  { key: 'source', label: 'Source', width: 110, render: (r) => <Pill tone={SOURCE_TONE[r.source] ?? 'neutral'} icon={false}>{r.source.toUpperCase()}</Pill> },
  { key: 'outcome', label: 'Outcome', kind: 'status', width: 120 },
  { key: 'ip', label: 'IP address', kind: 'mono', width: 130 },
  { key: 'target_type', label: 'Target type', hidden: true },
];

function ChangeView({ changes }: { changes: any }) {
  if (changes == null) return <p className="text-sm text-muted-foreground">No change details recorded.</p>;
  const isDiff = typeof changes === 'object' && !Array.isArray(changes) && Object.values(changes).every((v: any) => v && typeof v === 'object' && 'from' in v && 'to' in v);
  if (isDiff) {
    return (
      <table className="w-full text-xs">
        <thead className="text-muted-foreground"><tr><th scope="col" className="text-left font-medium py-1">Field</th><th scope="col" className="text-left font-medium">Before</th><th scope="col" className="text-left font-medium">After</th></tr></thead>
        <tbody>{Object.entries<any>(changes).map(([k, v]) => (
          <tr key={k} className="border-t border-border align-top"><td className="py-1.5 pr-2 font-medium">{humanize(k)}</td>
            <td className="pr-2 font-mono break-all text-danger/90">{fmt(v.from)}</td><td className="font-mono break-all text-success">{fmt(v.to)}</td></tr>
        ))}</tbody>
      </table>
    );
  }
  return <pre className="rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap break-all max-h-96 overflow-auto">{JSON.stringify(changes, null, 2)}</pre>;
}
const fmt = (v: unknown) => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export default function AuditLogsPage() {
  return (
    <Page title="Audit Logs" description="Immutable record of sign-ins, configuration changes, approvals, exports, integration activity and AI actions. Sensitive values are masked."
      meta={<Pill tone="neutral" icon={<Lock aria-hidden />}>Read-only · append-only</Pill>}>
      <ResourceTable<AuditRow>
        resource="audit_events" stateKey="admin-audit" columns={COLUMNS} defaultSort="-at" selectable searchPlaceholder="Search actor, action or target…"
        filters={[
          { key: 'at', label: 'Time', kind: 'daterange' }, { key: 'actor_id', label: 'Actor', resource: 'users', kind: 'ref' }, { key: 'action', kind: 'enum', facet: true },
          { key: 'source' }, { key: 'outcome' }, { key: 'target_type', kind: 'enum', facet: true }, { key: 'ip', kind: 'text' },
        ]}
        exportTitle="Audit log extract"
        drawerTitle={(r) => <code className="text-sm">{r.action}</code>}
        drawer={(r) => (
          <div className="flex flex-col gap-5 p-5">
            <FieldList columns={2} items={[
              { label: 'Timestamp', value: fmtDateTime(r.at, undefined, true) },
              { label: 'Outcome', value: <Pill tone={r.outcome === 'success' ? 'good' : 'bad'}>{humanize(r.outcome)}</Pill> },
              { label: 'Actor', value: r.actor_id ? <Link className="text-primary hover:underline" to={`/admin/users/${r.actor_id}`}>{r.actor_label}</Link> : r.actor_label },
              { label: 'Source', value: r.source.toUpperCase() },
              { label: 'Target', value: r.target_label ?? '—' },
              { label: 'Target type', value: r.target_type ? humanize(r.target_type) : '—' },
              { label: 'IP address', value: r.ip ? <span className="font-mono">{r.ip}</span> : '—' },
              { label: 'Event ID', value: <span className="font-mono text-xs break-all">{r.id}</span> },
            ]} />
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">Change details (masked)</h3>
              <ChangeView changes={r.changes} />
            </div>
            <p className="text-xs text-muted-foreground">Audit events cannot be edited or deleted. Retention is governed in Data Retention & Privacy.</p>
          </div>
        )}
        emptyState={<EmptyState icon={<ScrollText />} title="No audit events" description="Events are recorded automatically as people and systems use the platform." />}
      />
    </Page>
  );
}
