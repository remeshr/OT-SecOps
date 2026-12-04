import { Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { Panel } from '@/components/app/record-detail';
import { Button } from '@/components/ui/button';
import { useCreateRedirect } from '@/modules/threats/common';
import { BackupTable, CoverageKpis, FailuresAndGaps, useCoverage } from './shared';

export default function BackupStatusPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  useCreateRedirect('/backups/status/new', ['asset_id', 'policy_id', 'backup_type']);
  const cov = useCoverage();
  return (
    <Page title="Backup Status" description="Backup coverage of OT assets. “Backup completed” and “restore verified” are tracked separately — only a passed restore test proves a backup can be recovered."
      actions={can('backups:write') && <Button onClick={() => navigate('/backups/status/new')}><Plus className="size-4" />Register backup</Button>}>
      <CoverageKpis cov={cov.data} base="/backups/status" />
      {cov.data && cov.data.bySite.length > 1 && (
        <Panel title="Coverage by site" description="Completed backup vs verified restore, per site.">
          <ul className="flex flex-col gap-2">
            {cov.data.bySite.map((s) => (
              <li key={s.site} className="grid grid-cols-1 sm:grid-cols-[minmax(8rem,14rem)_1fr_auto] items-center gap-1.5 sm:gap-3 text-xs">
                <span className="truncate text-sm">{s.site}</span>
                <span className="flex flex-col gap-1" aria-label={`${s.site}: ${s.covered} of ${s.required} backed up, ${s.verified} restore-verified`}>
                  <span className="h-2 rounded-full bg-accent overflow-hidden"><span className="block h-full bg-primary/70" style={{ width: `${s.required ? (s.covered / s.required) * 100 : 0}%` }} /></span>
                  <span className="h-2 rounded-full bg-accent overflow-hidden"><span className="block h-full bg-success" style={{ width: `${s.required ? (s.verified / s.required) * 100 : 0}%` }} /></span>
                </span>
                <span className="tabular text-muted-foreground sm:w-44 sm:text-right">{s.covered}/{s.required} backed up · {s.verified} verified</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[0.6875rem] text-muted-foreground"><span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-primary/70" />Backup completed</span><span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-success" />Restore verified</span></div>
        </Panel>
      )}
      <FailuresAndGaps cov={cov.data} loading={cov.isLoading} error={cov.error} retry={() => cov.refetch()} />
      <BackupTable stateKey="backup_records" title="Backup status" />
    </Page>
  );
}
