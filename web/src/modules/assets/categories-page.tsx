import { useEffect, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, Layers, Pencil, Plus, Trash2 } from 'lucide-react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, errorMessage, patch } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate, useRecord } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { FieldList, Panel } from '@/components/app/record-detail';
import { EnumSelect } from '@/components/app/pickers';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState, PageSkeleton } from '@/components/app/states';
import { Pill, SeverityBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import type { CustomFieldDef } from './asset-actions';
import { iconForCategory } from './shared';

interface CategoryRow { id: string; key: string; name: string; description?: string; icon?: string; default_criticality?: string; custom_fields: CustomFieldDef[]; asset_count: number; updated_at: string }

const TYPES = [{ value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }, { value: 'date', label: 'Date' }, { value: 'bool', label: 'Yes / no' }, { value: 'select', label: 'Choice list' }];
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'f_$1').slice(0, 40);

function CustomFieldsEditor({ category, canWrite, onSaved }: { category: CategoryRow; canWrite: boolean; onSaved: () => void }) {
  const invalidate = useInvalidate();
  const [rows, setRows] = useState<(CustomFieldDef & { optionsText?: string })[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setRows((category.custom_fields ?? []).map((f) => ({ ...f, optionsText: (f.options ?? []).join(', ') }))); setError(null); }, [category]);
  const dirty = JSON.stringify(rows.map(({ optionsText, ...f }) => ({ ...f, options: f.type === 'select' ? (optionsText ?? '').split(',').map((o) => o.trim()).filter(Boolean) : undefined })))
    !== JSON.stringify((category.custom_fields ?? []).map((f) => ({ ...f, options: f.type === 'select' ? f.options : undefined })));
  const set = (i: number, p: Partial<CustomFieldDef & { optionsText?: string }>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const move = (i: number, d: -1 | 1) => { const a = [...rows]; [a[i], a[i + d]] = [a[i + d], a[i]]; setRows(a); };
  const save = async () => {
    setBusy(true); setError(null);
    try {
      const custom_fields = rows.map(({ optionsText, ...f }) => ({ key: f.key, label: f.label, type: f.type, required: !!f.required, ...(f.type === 'select' ? { options: (optionsText ?? '').split(',').map((o) => o.trim()).filter(Boolean) } : {}) }));
      await patch(`/r/asset_categories/${category.id}`, { custom_fields });
      invalidate('asset_categories'); toast.success('Custom fields saved'); onSaved();
    } catch (e) { setError(e instanceof ApiError ? e.message : errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">Custom fields appear on every {category.name} asset under Technical details. Required fields are enforced when the custom fields are edited. Removing a field hides it but keeps existing values in the asset record.</p>
      {error && <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</div>}
      {!rows.length && <p className="text-sm text-muted-foreground rounded-lg border border-dashed border-border p-4 text-center">No custom fields defined.</p>}
      {rows.map((r, i) => (
        <fieldset key={i} className="rounded-lg border border-border p-3 flex flex-col gap-2" disabled={!canWrite}>
          <legend className="sr-only">Custom field {i + 1}</legend>
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_140px]">
            <Input aria-label="Label" placeholder="Label (e.g. Rack position)" value={r.label} onChange={(e) => set(i, { label: e.target.value, ...(r.key && r.key !== slug(r.label) ? {} : { key: slug(e.target.value) }) })} />
            <Input aria-label="Key" placeholder="key" className="font-mono text-xs" value={r.key} onChange={(e) => set(i, { key: e.target.value })} />
            <EnumSelect value={r.type} onChange={(v) => set(i, { type: (v as any) ?? 'text' })} options={TYPES} />
          </div>
          {r.type === 'select' && <Input aria-label="Options" placeholder="Options, comma separated (e.g. SIL 1, SIL 2, SIL 3)" value={r.optionsText ?? ''} onChange={(e) => set(i, { optionsText: e.target.value })} />}
          <div className="flex items-center gap-2 text-sm">
            <label className="flex items-center gap-2"><Switch checked={!!r.required} onCheckedChange={(v) => set(i, { required: v })} aria-label="Required" />Required</label>
            {canWrite && <div className="ms-auto flex gap-1">
              <Button type="button" variant="ghost" mode="icon" size="sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp className="size-3.5" /></Button>
              <Button type="button" variant="ghost" mode="icon" size="sm" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown className="size-3.5" /></Button>
              <Button type="button" variant="ghost" mode="icon" size="sm" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Remove ${r.label || 'field'}`}><Trash2 className="size-3.5" /></Button>
            </div>}
          </div>
        </fieldset>
      ))}
      {canWrite && (
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setRows([...rows, { key: '', label: '', type: 'text', required: false }])} disabled={rows.length >= 40}><Plus className="size-3.5" />Add field</Button>
          <Button size="sm" className="ms-auto" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save custom fields'}</Button>
        </div>
      )}
    </div>
  );
}

function CategoryDetail({ id }: { id: string }) {
  const navigate = useNavigate();
  const rec = useRecord<CategoryRow>('asset_categories', id);
  const c = rec.data?.data;
  const Icon = iconForCategory(c?.key, c?.icon);
  if (rec.isLoading) return <PageSkeleton />;
  if (rec.isError || !c) return <Page title="Category unavailable" crumbs={[{ title: 'Category' }]}><Card><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Card></Page>;
  const canWrite = !!rec.data?.permissions.write;
  return (
    <Page title={c.name} description={c.description ?? 'Asset category'} crumbs={[{ title: c.name }]}
      meta={<Icon className="size-4 text-muted-foreground" aria-hidden />}
      actions={<>
        <Button variant="ghost" onClick={() => navigate('/assets/categories')}><ArrowLeft className="size-4" />All categories</Button>
        {canWrite && <Button variant="outline" onClick={() => navigate(`/assets/categories/${c.id}/edit`)}><Pencil className="size-4" />Edit category</Button>}
      </>}>
      <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Panel title="Details">
          <FieldList columns={1} items={[
            { label: 'Key', value: <span className="font-mono text-xs">{c.key}</span> },
            { label: 'Default criticality', value: <SeverityBadge value={c.default_criticality} /> },
            { label: 'Assets', value: <Link className="text-primary hover:underline" to={`/assets?f=${encodeURIComponent(JSON.stringify({ category_id: [c.id] }))}`}>{c.asset_count} asset(s)</Link> },
          ]} />
        </Panel>
        <Panel title="Custom fields" className="min-w-0">
          <CustomFieldsEditor category={c} canWrite={canWrite} onSaved={() => rec.refetch()} />
        </Panel>
      </div>
    </Page>
  );
}

const COLUMNS: ColumnSpec<CategoryRow>[] = [
  { key: 'name', label: 'Category', kind: 'title', width: 260, sub: (r) => r.description ?? '' },
  { key: 'key', label: 'Key', kind: 'mono', width: 140 },
  { key: 'default_criticality', label: 'Default criticality', kind: 'severity', width: 150 },
  { key: 'custom_fields', label: 'Custom fields', width: 260, render: (r) => r.custom_fields?.length
    ? <span className="flex flex-wrap gap-1">{r.custom_fields.slice(0, 3).map((f) => <Pill key={f.key} tone="neutral" icon={false}>{f.label}{f.required ? ' *' : ''}</Pill>)}{r.custom_fields.length > 3 && <span className="text-xs text-muted-foreground">+{r.custom_fields.length - 3}</span>}</span>
    : <span className="text-xs text-muted-foreground">None</span> },
  { key: 'asset_count', label: 'Assets', kind: 'number', width: 100, align: 'right' },
  { key: 'updated_at', label: 'Updated', kind: 'relative', width: 120 },
];

export default function CategoriesPage() {
  const { can } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  if (params.get('create') === '1') return <Navigate to="/assets/categories/new" replace />;
  if (id) return <CategoryDetail id={id} />;
  return (
    <Page title="Asset Categories" description="Categories classify assets, set default criticality and define custom fields captured for each asset type."
      actions={can('assets:write') && <Button onClick={() => navigate('/assets/categories/new')}><Plus className="size-4" />New category</Button>}>
      <ResourceTable<CategoryRow>
        resource="asset_categories" columns={COLUMNS} defaultSort="name" selectable={false} filters={[{ key: 'default_criticality' }]}
        onRowClick={(r) => navigate(`/assets/categories/${r.id}`)} searchPlaceholder="Search categories…" exportTitle="Asset categories"
        emptyState={<EmptyState icon={<Layers />} title="No categories" description="Create categories such as PLCs, HMIs or safety systems to classify assets." />}
      />
    </Page>
  );
}
