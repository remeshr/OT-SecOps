import { FileText, Palette } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { ResourceTable } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { LastUpdated, ReadOnlyNotice, SaveBar, SettingRow, SettingsCard, SettingsSkeletonRows, ToggleRow, useHashScroll, useSettingForm } from './settings-kit';

interface ReportBranding { primaryColor: string; confidentiality: string; footerNote: string; showLogo: boolean }
const hexOk = (v?: string) => !!v && /^#[0-9a-fA-F]{6}$/.test(v);

export default function ReportBrandingPage() {
  const { org, productName, can } = useAuth();
  const navigate = useNavigate();
  const form = useSettingForm<ReportBranding>('report_branding');
  const d = form.draft;
  const ro = form.readOnly;
  useHashScroll(form.ready);
  const colour = hexOk(d.primaryColor) ? d.primaryColor : '#1E4E8C';

  return (
    <Page title="Report Branding" description="Presentation of generated PDF and Excel reports: colours, confidentiality marking and footer." meta={<LastUpdated form={form} />}>
      <ReadOnlyNotice show={ro} />
      {!form.ready ? <SettingsSkeletonRows rows={4} /> : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] max-w-6xl">
          <SettingsCard title="Report appearance" icon={<Palette />}>
            <SettingRow id="rb-colour" label="Primary colour" help="Title block, table headers and chart accents." error={form.errors.primaryColor}>
              <div className="flex items-center gap-2">
                <input type="color" aria-label="Report colour picker" value={colour} disabled={ro} onChange={(e) => form.set('primaryColor', e.target.value.toUpperCase())} className="h-8.5 w-10 cursor-pointer rounded-md border border-input bg-background p-1" />
                <Input value={d.primaryColor} onChange={(e) => form.set('primaryColor', e.target.value)} className="w-32 font-mono uppercase" maxLength={7} disabled={ro} aria-label="Report colour hex value" />
              </div>
            </SettingRow>
            <SettingRow id="rb-confidentiality" label="Confidentiality marking" help="Printed in the header and footer of every page." error={form.errors.confidentiality}>
              <Input value={d.confidentiality} onChange={(e) => form.set('confidentiality', e.target.value)} maxLength={200} disabled={ro} />
            </SettingRow>
            <SettingRow id="rb-footer" label="Footer note" help="Optional text such as a distribution statement or document owner." error={form.errors.footerNote}>
              <Textarea rows={2} value={d.footerNote} onChange={(e) => form.set('footerNote', e.target.value)} maxLength={300} disabled={ro} />
            </SettingRow>
            <ToggleRow id="rb-logo" label="Show the organisation logo" checked={d.showLogo} onChange={(v) => form.set('showLogo', v)} disabled={ro}
              help={org?.branding?.logoUrl ? 'Uses the logo from Organisation Settings.' : <>No logo is uploaded yet — <Link to="/admin/organisation#org-logo" className="text-primary hover:underline">add one in Organisation Settings</Link>.</>} />
          </SettingsCard>
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">Preview (first page)</span>
            <div className="aspect-[1/1.414] rounded-lg border border-border bg-white text-[#0f172a] shadow-sm overflow-hidden flex flex-col text-[9px]" aria-label="Report preview">
              <div className="h-1.5" style={{ background: colour }} />
              <div className="px-4 pt-3 flex items-center justify-between">
                {d.showLogo && org?.branding?.logoUrl ? <img src={org.branding.logoUrl} alt="" className="h-5 max-w-20 object-contain" /> : <span className="font-semibold" style={{ color: colour }}>{productName}</span>}
                <span className="uppercase tracking-wide text-[7px] text-[#b42318] font-semibold">{d.confidentiality}</span>
              </div>
              <div className="px-4 pt-4"><div className="text-[13px] font-semibold" style={{ color: colour }}>Vulnerability exposure and ageing</div><div className="text-[#5b6b80]">{org?.name} · All authorised sites</div></div>
              <div className="px-4 pt-3 grid grid-cols-3 gap-1.5">{['Open', 'Critical', 'Overdue'].map((k, i) => <div key={k} className="rounded border border-[#e5e9f0] p-1.5"><div className="text-[#5b6b80]">{k}</div><div className="text-[12px] font-semibold">{[128, 9, 14][i]}</div></div>)}</div>
              <div className="px-4 pt-3"><div className="rounded-t px-1.5 py-1 text-white font-medium" style={{ background: colour }}>Asset · Finding · Severity · Due</div>{[0, 1, 2, 3].map((r) => <div key={r} className="border-b border-[#e5e9f0] h-3.5" />)}</div>
              <div className="mt-auto px-4 py-2 border-t border-[#e5e9f0] flex justify-between text-[7px] text-[#5b6b80]"><span>{d.footerNote || d.confidentiality}</span><span>Page 1 of 4</span></div>
            </div>
            <span className="text-[0.6875rem] text-muted-foreground">Illustrative layout with sample numbers.</span>
          </div>
        </div>
      )}
      {can('reports:read') && (
        <SettingsCard id="rb-templates" title="Report templates" icon={<FileText />} description="System and custom templates. Open one in the Custom Report Builder to change its content." className="max-w-6xl"
          actions={<Button size="sm" variant="outline" asChild><Link to="/reports/builder">Open report builder</Link></Button>}>
          <div className="p-3">
            <ResourceTable resource="report_templates" stateKey="admin-report-templates" pageSize={10} selectable={false} compact defaultSort="name"
              columns={[{ key: 'ref', label: 'Ref', kind: 'mono', width: 110 }, { key: 'name', label: 'Template', kind: 'title', width: 300, href: (r: any) => `/reports/builder?template=${r.id}` },
                { key: 'report_type', label: 'Type', kind: 'status', width: 200 }, { key: 'is_system', label: 'Origin', width: 120, render: (r: any) => r.is_system ? <Pill tone="neutral" icon={false}>System</Pill> : <Pill tone="brand" icon={false}>Custom</Pill> },
                { key: 'created_by_name', label: 'Created by', kind: 'user', width: 160 }]}
              onRowClick={(r: any) => navigate(`/reports/builder?template=${r.id}`)}
              emptyState={<EmptyState icon={<FileText />} title="No report templates" className="py-8" />} />
          </div>
        </SettingsCard>
      )}
      <SaveBar form={form} />
    </Page>
  );
}
