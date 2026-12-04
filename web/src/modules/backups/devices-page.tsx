import { Cpu } from 'lucide-react';
import { Page } from '@/components/app/page';
import { BackupTable, CoverageKpis, DEVICE_CATEGORIES, FailuresAndGaps, useCoverage } from './shared';

export default function DeviceBackupsPage() {
  const cov = useCoverage(DEVICE_CATEGORIES);
  return (
    <Page title="PLC & Device Backups" description="Configuration and project backups of PLCs, RTUs, DCS controllers, safety systems, HMIs and industrial network equipment.">
      <div role="note" className="flex items-start gap-2.5 rounded-lg border border-info/25 bg-info-soft px-3 py-2.5 text-xs text-info">
        <Cpu className="size-4 shrink-0 mt-px" aria-hidden />
        <p>Device configuration backups are collected by vendor tools or the backup platform; OT Security Operations records their results and does not read from or write to controllers.
          Compare the latest backup with the running configuration in Configuration Management before relying on it, and verify restores on a test bench or spare controller.</p>
      </div>
      <CoverageKpis cov={cov.data} base="/backups/devices" />
      <FailuresAndGaps cov={cov.data} loading={cov.isLoading} error={cov.error} retry={() => cov.refetch()} />
      <BackupTable stateKey="backup_records-devices" baseFilters={{ category_key: DEVICE_CATEGORIES }} title="PLC and device configuration backups" />
    </Page>
  );
}
