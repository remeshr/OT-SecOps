import { useMemo } from 'react';
import { Download, FileDown, Info } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { downloadFile, errorMessage } from '@/lib/api';
import { fmtBytes, fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useRecord } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { FORMATS, formatOfMime } from './format-picker';
import { RecentOutputs } from './recent-outputs';
import { useCatalog } from './use-reports';

interface FileRow { id: string; filename: string; kind: string; mime_type: string; size_bytes: number; resource: string | null; created_at: string; expires_at: string | null; download_count: number; created_by_name?: string }
const expired = (r: { expires_at: string | null }) => !!r.expires_at && new Date(r.expires_at) < new Date();
const fmtLabel = (m: string) => formatOfMime(m).label;

function download(r: FileRow) {
  if (expired(r)) { toast.error('This download link has expired. Generate the report again.'); return; }
  downloadFile(`/files/${r.id}/download`, r.filename).catch((e) => toast.error(errorMessage(e)));
}

/** Arrived from an emailed link: show that file with its current availability (permission is re-checked on download). */
function LinkedFile({ id }: { id: string }) {
  const f = useRecord<FileRow>('files', id);
  if (f.isLoading) return null;
  if (f.isError) return <ErrorState error={f.error} className="rounded-xl border border-border bg-card py-8" />;
  const r = f.data!.data;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3" role="region" aria-label="Linked file">
      <FileDown className="size-5 text-primary" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-mono truncate">{r.filename}</div>
        <div className="text-xs text-muted-foreground">{fmtLabel(r.mime_type)} · {fmtBytes(r.size_bytes)} · created {fmtDateTime(r.created_at)}{r.created_by_name ? ` by ${r.created_by_name}` : ''} · {expired(r) ? 'link expired' : `link expires ${fmtRelative(r.expires_at)}`}</div>
      </div>
      {expired(r) ? <Pill tone="neutral">Expired</Pill> : <Button onClick={() => download(r)}><Download className="size-4" />Download</Button>}
    </div>
  );
}

export default function ExportsPage() {
  const { user } = useAuth();
  const cat = useCatalog();
  const [params] = useSearchParams();
  const fileId = params.get('file');
  const typeName = (k: string | null) => (k ? cat.data?.find((t) => t.key === k)?.name ?? humanize(k) : '—');
  const base = useMemo(() => ({ kind: ['export', 'report'], created_by: user ? [user.id] : [] }), [user]);
  const columns: ColumnSpec<FileRow>[] = [
    { key: 'filename', label: 'File', kind: 'title', width: 320, sub: (r) => (r.kind === 'report' ? typeName(r.resource) : `${humanize(r.resource)} export`) },
    { key: 'mime_type', label: 'Format', width: 90, render: (r) => fmtLabel(r.mime_type) },
    { key: 'kind', label: 'Kind', kind: 'status', width: 100 },
    { key: 'size_bytes', label: 'Size', kind: 'bytes', width: 90 },
    { key: 'created_at', label: 'Generated', kind: 'datetime', width: 170 },
    { key: 'expires_at', label: 'Link', width: 170, render: (r) => (expired(r) ? <Pill tone="neutral">Expired {fmtRelative(r.expires_at)}</Pill> : r.expires_at ? <span className="text-xs">Expires {fmtRelative(r.expires_at)}</span> : <span className="text-xs text-muted-foreground">No expiry</span>) },
    { key: 'download_count', label: 'Downloads', kind: 'number', width: 100 },
  ];
  return (
    <Page title="Export History" description="Reports and exports you generated. Files are produced in the background; downloads re-check your current permission.">
      {fileId && <LinkedFile id={fileId} />}
      <RecentOutputs limit={15} title="Recent jobs" />
      <ResourceTable<FileRow>
        resource="files"
        stateKey="report-files"
        columns={columns}
        baseFilters={base}
        filters={[{ key: 'kind', options: [{ value: 'report', label: 'Report' }, { value: 'export', label: 'Table export' }] }, { key: 'mime_type', label: 'Format', kind: 'enum', options: FORMATS.map((f) => ({ value: f.mime, label: f.label })) }]}
        defaultSort="-created_at"
        searchPlaceholder="Search file names…"
        selectable={false}
        onRowClick={download}
        rowActions={(r) => [{ label: 'Download', icon: Download, onSelect: () => download(r), hidden: () => expired(r) }]}
        emptyState={<EmptyState icon={<FileDown />} title="No generated files" description="Generate a report from the reporting centre or export any table to see it here." />}
      />
      <p className="inline-flex items-start gap-1.5 text-xs text-muted-foreground"><Info className="size-3.5 mt-0.5 shrink-0" aria-hidden />Retention: generated files expire after 7 days (scheduled reports use the link expiry set on the schedule). Expired files cannot be downloaded — generate the report again. Shared files from other users are not listed here.</p>
    </Page>
  );
}
