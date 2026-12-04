import { useState } from 'react';
import { FlaskConical, Pencil, Plus, ShieldCheck } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { fmtDateTime } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useAction } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { FieldList } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { EnumSelect } from '@/components/app/pickers';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, Field, Notice } from '../vulnerabilities/kit';

interface TestRow {
  id: string; ref: string; patch_id: string; patch_ref: string; patch_title: string; vendor?: string; environment: string; target_equivalence?: string; dependencies?: string; test_plan?: string;
  outcome: string; findings?: string; operational_acceptance: string; tested_by?: string; tested_by_name?: string; tested_at?: string; signed_off_by_name?: string; signed_off_at?: string; created_at: string; updated_at: string;
}

const COLUMNS: ColumnSpec<TestRow>[] = [
  { key: 'ref', label: 'Test', kind: 'mono', width: 100 },
  { key: 'patch_title', label: 'Update', kind: 'title', width: 280, sub: (r) => `${r.patch_ref}${r.vendor ? ` · ${r.vendor}` : ''}`, href: (r) => `/patches/${r.patch_id}` },
  { key: 'environment', label: 'Environment', width: 220 },
  { key: 'target_equivalence', label: 'Target equivalence', width: 240, render: (r) => <span className="text-xs line-clamp-2">{r.target_equivalence ?? '—'}</span> },
  { key: 'outcome', label: 'Outcome', kind: 'status', width: 150 },
  { key: 'operational_acceptance', label: 'Operational acceptance', kind: 'status', width: 170 },
  { key: 'tested_by_name', label: 'Tester', kind: 'user', width: 150 },
  { key: 'tested_at', label: 'Tested', kind: 'date', width: 110 },
  { key: 'signed_off_by_name', label: 'Sign-off', width: 170, render: (r) => r.signed_off_by_name ? <span className="inline-flex items-center gap-1 text-success text-xs"><ShieldCheck className="size-3.5" />{r.signed_off_by_name}</span> : <span className="text-xs text-muted-foreground">Not signed off</span> },
  { key: 'dependencies', label: 'Dependencies', hidden: true, width: 200 },
  { key: 'findings', label: 'Findings / evidence', hidden: true, width: 260 },
];

function SignOff({ t, close }: { t: TestRow; close: () => void }) {
  const { can, user } = useAuth();
  const [open, setOpen] = useState(false);
  const [s, setS] = useState({ decision: 'accept', comment: '' });
  const act = useAction(`/patch-tests/${t.id}/sign-off`, { invalidate: ['patch_tests', 'patches'], success: 'Sign-off recorded — update readiness refreshed', onSuccess: () => { setOpen(false); close(); } });
  const done = ['passed', 'passed_with_issues', 'failed'].includes(t.outcome);
  let why: string | null = null;
  if (t.signed_off_at) why = null;
  else if (!can('patches:approve')) why = 'Sign-off requires patches:approve.';
  else if (t.tested_by === user?.id) why = 'Separation of duties: the tester cannot sign off their own test.';
  else if (!done) why = 'The test must be completed (passed, passed with issues or failed) first.';
  return (
    <>
      {t.signed_off_at ? <Notice tone={t.operational_acceptance === 'accepted' ? 'good' : 'bad'} title={`Signed off by ${t.signed_off_by_name}`}>{fmtDateTime(t.signed_off_at)} · operational acceptance {t.operational_acceptance}</Notice>
        : why ? <Notice tone="info">{why}</Notice>
        : !open && <Button className="self-start" onClick={() => setOpen(true)}><ShieldCheck className="size-4" />Sign off</Button>}
      <ActionPanel open={open} onOpenChange={setOpen} title={`Sign off ${t.ref}`} description="Acceptance marks the update compatible (or compatible with conditions) and its test passed; rejection marks it incompatible."
        onSubmit={() => act.mutate(s)} pending={act.isPending} disabled={s.decision === 'reject' && !s.comment.trim()} submitLabel="Record sign-off">
        <Field label="Operational acceptance" htmlFor="so-d"><EnumSelect id="so-d" value={s.decision} onChange={(v) => setS({ ...s, decision: v ?? 'accept' })} options={[{ value: 'accept', label: t.outcome === 'failed' ? 'Accept failed result (marks incompatible)' : 'Accept' }, { value: 'reject', label: 'Reject' }]} /></Field>
        <Field label={s.decision === 'reject' ? 'Reason (required)' : 'Comment'} htmlFor="so-c"><Textarea id="so-c" rows={3} value={s.comment} onChange={(e) => setS({ ...s, comment: e.target.value })} /></Field>
      </ActionPanel>
    </>
  );
}

export default function TestingPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  return (
    <Page title="Compatibility & Testing" description="Lab and staging tests with target-equivalence notes, dependencies, outcomes and evidence. Independent sign-off determines whether an update counts as validated."
      actions={can('patches:write') && <Button onClick={() => navigate('/patches/testing/new')}><Plus className="size-4" />Record test</Button>}>
      <ResourceTable<TestRow> resource="patch_tests" columns={COLUMNS} defaultSort="-created_at" exportTitle="Compatibility tests"
        filters={[{ key: 'outcome' }, { key: 'operational_acceptance' }, { key: 'patch_id', label: 'Update', kind: 'ref', resource: 'patches' }, { key: 'vendor', kind: 'enum', facet: true }, { key: 'environment', kind: 'enum', facet: true }, { key: 'tested_at', kind: 'daterange' }]}
        drawerTitle={(r) => `${r.ref} · ${r.patch_title}`}
        drawer={(r, close) => (
          <div className="p-4 sm:p-5 flex flex-col gap-5 min-w-0">
            <div className="flex flex-wrap gap-1.5"><StatusBadge value={r.outcome} /><StatusBadge value={r.operational_acceptance} /></div>
            <FieldList columns={1} items={[
              { label: 'Update', value: <Link className="hover:text-primary" to={`/patches/${r.patch_id}`}>{r.patch_ref} — {r.patch_title}</Link> },
              { label: 'Environment', value: r.environment }, { label: 'Target equivalence', value: r.target_equivalence }, { label: 'Dependencies', value: r.dependencies },
              { label: 'Test plan', value: r.test_plan }, { label: 'Findings / evidence', value: r.findings ? <p className="whitespace-pre-wrap">{r.findings}</p> : null },
              { label: 'Tester', value: r.tested_by_name ? `${r.tested_by_name} · ${fmtDateTime(r.tested_at)}` : null },
            ]} />
            <SignOff t={r} close={close} />
            {can('patches:write') && !r.signed_off_at && <Button variant="outline" className="self-start" onClick={() => navigate(`/patches/testing/${r.id}/edit`)}><Pencil className="size-4" />Edit test record</Button>}
          </div>
        )}
        emptyState={<EmptyState icon={<FlaskConical />} title="No compatibility tests" description="Record a lab, staging or vendor-lab test for each update before planning a deployment." />} />
    </Page>
  );
}
