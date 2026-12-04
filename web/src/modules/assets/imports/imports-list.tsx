import { FileSpreadsheet, Upload } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Button } from '@/components/ui/button';

interface ImportRow { id: string; ref: string; filename: string; status: string; total_rows: number; valid_rows: number; error_rows: number; duplicate_rows: number; created_rows: number; updated_rows: number; created_by_name?: string; created_at: string; finished_at?: string }

const num = (v: number, tone?: string) => <span className={v ? tone : 'text-muted-foreground'}>{v ?? 0}</span>;
const COLUMNS: ColumnSpec<ImportRow>[] = [
  { key: 'ref', label: 'Import', kind: 'mono', width: 110 },
  { key: 'filename', label: 'File', kind: 'title', width: 260, sub: (r) => r.created_by_name ?? '—' },
  { key: 'status', label: 'Status', kind: 'status', width: 130 },
  { key: 'total_rows', label: 'Rows', width: 80, align: 'right', render: (r) => <span className="tabular">{r.total_rows}</span> },
  { key: 'error_rows', label: 'Errors', width: 80, align: 'right', render: (r) => <span className="tabular">{num(r.error_rows, 'text-danger font-medium')}</span> },
  { key: 'duplicate_rows', label: 'Matches', width: 90, align: 'right', render: (r) => <span className="tabular">{num(r.duplicate_rows, 'text-warning')}</span> },
  { key: 'created_rows', label: 'Created', width: 90, align: 'right', render: (r) => <span className="tabular">{num(r.created_rows, 'text-success')}</span> },
  { key: 'updated_rows', label: 'Updated', width: 90, align: 'right', render: (r) => <span className="tabular">{num(r.updated_rows, 'text-info')}</span> },
  { key: 'created_at', label: 'Uploaded', kind: 'datetime', width: 160 },
  { key: 'finished_at', label: 'Finished', kind: 'datetime', width: 160, hidden: true },
];

export function ImportsTable({ compact }: { compact?: boolean }) {
  const { can } = useAuth();
  return (
    <ResourceTable<ImportRow>
      resource="import_runs" stateKey={compact ? 'imports-recent' : 'imports'} columns={COLUMNS} defaultSort="-created_at" compact={compact} selectable={!compact}
      pageSize={compact ? 10 : 25} filters={[{ key: 'status' }, { key: 'error_rows', label: 'Errors', kind: 'numberrange' }]}
      searchPlaceholder="Search file or import ID…" rowHref={(r) => `/imports/${r.id}`} exportTitle="Asset import history"
      emptyState={<EmptyState icon={<FileSpreadsheet />} title="No imports yet" description="Upload an Excel or CSV asset register to bulk-create or update assets with a validation preview."
        action={can('assets:write') && <Button asChild><Link to="/assets/discovery?import=1"><Upload className="size-4" />Import assets</Link></Button>} />}
    />
  );
}

export default function ImportsListPage() {
  const { can } = useAuth();
  return (
    <Page title="Import History" description="Every asset import with its validation results, duplicate decisions and outcome."
      actions={can('assets:write') && <Button asChild><Link to="/assets/discovery?import=1"><Upload className="size-4" />New import</Link></Button>}>
      <ImportsTable />
    </Page>
  );
}
