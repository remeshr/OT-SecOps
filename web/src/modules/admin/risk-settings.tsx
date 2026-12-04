import { CalendarClock, Grid3x3, Scale, ShieldAlert, SlidersHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Page } from '@/components/app/page';
import { SeverityBadge } from '@/components/app/status';
import { Input } from '@/components/ui/input';
import { LastUpdated, NumberInput, ReadOnlyNotice, SaveBar, SettingRow, SettingsCard, SettingsSkeletonRows, useHashScroll, useSettingForm } from './settings-kit';

interface Risk {
  likelihood: string[]; impact: string[]; thresholds: { critical: number; high: number; medium: number }; safetyReviewThreshold: number;
  vulnPriorityWeights: Record<string, number>; slaDays: { critical: number; high: number; medium: number; low: number };
}
const WEIGHT_LABELS: Record<string, [string, string]> = {
  severity: ['CVSS severity', 'Base severity of the vulnerability.'], criticality: ['Asset criticality', 'Operational importance of affected assets.'],
  exposure: ['Network exposure', 'Reachability across zones, remote access and internet exposure.'], exploit: ['Exploitability', 'Known exploitation (KEV) and public exploit code.'],
  confidence: ['Match confidence', 'Confidence that the affected product matches the asset.'], compensatingControlCredit: ['Compensating control credit', 'Reduction for documented mitigating controls.'],
};

export default function RiskSettingsPage() {
  const form = useSettingForm<Risk>('risk');
  const d = form.draft;
  const ro = form.readOnly;
  useHashScroll(form.ready);
  const rating = (score: number) => (score >= d.thresholds.critical ? 'critical' : score >= d.thresholds.high ? 'high' : score >= d.thresholds.medium ? 'medium' : 'low');
  const weights = d.vulnPriorityWeights ?? {};
  const positive = Object.entries(weights).filter(([k]) => k !== 'compensatingControlCredit').reduce((t, [, v]) => t + Number(v || 0), 0);

  return (
    <Page title="Risk & Severity" description="How risk ratings, remediation deadlines and vulnerability priorities are calculated across the organisation." meta={<LastUpdated form={form} />}>
      <ReadOnlyNotice show={ro} />
      {!form.ready ? <SettingsSkeletonRows rows={6} /> : (
        <div className="grid gap-5 max-w-5xl">
          <SettingsCard id="risk-scales" title="Likelihood & impact scales" icon={<Grid3x3 />} description="Five-point scales used in risk assessments. Labels only; the score is likelihood × impact (1–25).">
            <div className="grid gap-5 p-5 md:grid-cols-2">
              {(['likelihood', 'impact'] as const).map((axis) => (
                <fieldset key={axis} className="flex flex-col gap-2">
                  <legend className="text-sm font-medium mb-1 capitalize">{axis}</legend>
                  {d[axis].map((l, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="w-5 text-xs text-muted-foreground tabular">{i + 1}</span>
                      <Input aria-label={`${axis} level ${i + 1}`} value={l} maxLength={40} disabled={ro} onChange={(e) => form.set(axis, d[axis].map((x, j) => (j === i ? e.target.value : x)))} />
                    </div>
                  ))}
                </fieldset>
              ))}
            </div>
            <div className="px-5 pb-5 overflow-x-auto">
              <table className="text-xs border-separate border-spacing-1" aria-label="Risk matrix preview">
                <thead><tr><th scope="col" className="sr-only">Likelihood</th>{d.impact.map((l, i) => <th key={i} scope="col" className="font-medium text-muted-foreground px-1 pb-1 max-w-24 truncate">{l}</th>)}</tr></thead>
                <tbody>
                  {[...d.likelihood].map((l, li) => ({ l, li })).reverse().map(({ l, li }) => (
                    <tr key={li}>
                      <th scope="row" className="text-right font-medium text-muted-foreground pr-2 whitespace-nowrap">{l}</th>
                      {d.impact.map((_, ii) => {
                        const score = (li + 1) * (ii + 1); const r = rating(score);
                        return <td key={ii} className={cn('w-20 h-9 rounded text-center tabular font-medium border', r === 'critical' ? 'bg-danger-soft text-sev-critical border-sev-critical/30' : r === 'high' ? 'text-sev-high border-sev-high/30 bg-[color-mix(in_oklab,var(--sev-high)_12%,transparent)]' : r === 'medium' ? 'bg-warning-soft text-sev-medium border-sev-medium/30' : 'bg-success-soft text-sev-low border-sev-low/30')}>{score}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SettingsCard>

          <SettingsCard id="risk-thresholds" title="Rating thresholds" icon={<Scale />} description="Minimum score for each rating. Must satisfy critical > high > medium." footer={form.errors.thresholds && <span className="text-danger">{form.errors.thresholds}</span>}>
            {(['critical', 'high', 'medium'] as const).map((k) => (
              <SettingRow key={k} label={<SeverityBadge value={k} />} help={`Scores at or above this value are rated ${k}.`}>
                <NumberInput value={d.thresholds[k]} onChange={(v) => form.set('thresholds', { ...d.thresholds, [k]: v })} min={1} max={25} suffix="of 25" disabled={ro} />
              </SettingRow>
            ))}
          </SettingsCard>

          <SettingsCard id="risk-sla" title="Remediation SLA" icon={<CalendarClock />} description="Days allowed to remediate or formally accept a vulnerability, by priority. Used for due dates and overdue reporting." footer={form.errors.slaDays && <span className="text-danger">{form.errors.slaDays}</span>}>
            {(['critical', 'high', 'medium', 'low'] as const).map((k) => (
              <SettingRow key={k} label={<SeverityBadge value={k} />}>
                <NumberInput value={d.slaDays[k]} onChange={(v) => form.set('slaDays', { ...d.slaDays, [k]: v })} min={1} max={730} suffix="days" disabled={ro} />
              </SettingRow>
            ))}
          </SettingsCard>

          <SettingsCard id="risk-weights" title="Vulnerability priority weights" icon={<SlidersHorizontal />}
            description="Relative influence of each factor on the 0–100 priority score. Compensating controls subtract from the score."
            footer={<span className={positive === 100 ? '' : 'text-warning'}>Positive weights total {positive}{positive === 100 ? ' — balanced.' : '. A total of 100 keeps scores on a 0–100 scale.'}</span>}>
            {Object.keys(weights).map((k) => (
              <SettingRow key={k} label={WEIGHT_LABELS[k]?.[0] ?? k} help={WEIGHT_LABELS[k]?.[1]}>
                <div className="flex items-center gap-3">
                  <input type="range" min={0} max={100} value={weights[k]} disabled={ro} aria-label={`${WEIGHT_LABELS[k]?.[0] ?? k} weight`} onChange={(e) => form.set('vulnPriorityWeights', { ...weights, [k]: Number(e.target.value) })} className="flex-1 accent-[var(--primary)]" />
                  <span className="w-10 text-right tabular text-sm">{weights[k]}</span>
                </div>
              </SettingRow>
            ))}
          </SettingsCard>

          <SettingsCard id="risk-safety" title="Safety review" icon={<ShieldAlert />}>
            <SettingRow label="Safety review threshold" help="Changes affecting assets with impact at or above this level (1–5) require a completed safety review before approval.">
              <NumberInput value={d.safetyReviewThreshold} onChange={(v) => form.set('safetyReviewThreshold', v)} min={1} max={5} suffix={`impact ≥ ${d.impact[d.safetyReviewThreshold - 1] ?? ''}`} disabled={ro} />
            </SettingRow>
          </SettingsCard>
        </div>
      )}
      <SaveBar form={form} />
    </Page>
  );
}
