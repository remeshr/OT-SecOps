import type { DemoCtx } from '../demo.js';
import { ins } from './00_helpers.js';

/** Maintenance, blackout and shutdown windows. Seeded before vulnerabilities and patches, which both schedule into them. */
export async function seed(ctx: DemoCtx) {
  const at = (dayOffset: number, hourUtc: number) => {
    const d = new Date(ctx.now.getTime() + dayOffset * 86400_000);
    d.setUTCHours(hourUtc, 0, 0, 0);
    return d;
  };
  const W: { key: string; site: string; title: string; kind: string; start: Date; hours: number; status: string; owner: string; constraints: string }[] = [
    { key: 'nfd_aug', site: 'NFD', title: 'Reactor Hall monthly maintenance window (August)', kind: 'maintenance', start: at(-62, 21), hours: 8, status: 'completed', owner: 'engineer',
      constraints: 'Reactors R-101/R-102 in hot standby; no SIS bypasses; max 2 controllers offline concurrently.' },
    { key: 'nfd_utl', site: 'NFD', title: 'Utilities firmware window', kind: 'maintenance', start: at(-34, 20), hours: 10, status: 'completed', owner: 'engineer',
      constraints: 'Boiler B-2 must stay on line; B-1 may be taken down for 4 h. Steam header supported by package boiler.' },
    { key: 'nfd_pk2', site: 'NFD', title: 'Packaging Line 2 weekend window', kind: 'maintenance', start: at(-13, 6), hours: 12, status: 'completed', owner: 'engineer',
      constraints: 'Line 2 stopped; Line 1 unaffected. Filler CIP must complete before restart.' },
    { key: 'nfd_now', site: 'NFD', title: 'Packaging Line 2 hot-fix window', kind: 'maintenance', start: new Date(ctx.now.getTime() - 2 * 3600_000), hours: 6, status: 'in_progress', owner: 'engineer',
      constraints: 'Line 2 stopped for changeover; restart by end of window.' },
    { key: 'nfd_nov', site: 'NFD', title: 'Reactor Hall monthly maintenance window (November)', kind: 'maintenance', start: at(9, 21), hours: 8, status: 'scheduled', owner: 'engineer',
      constraints: 'Reactors in hot standby; process safety lead on call; no simultaneous work on ESD and DCS.' },
    { key: 'nfd_blackout', site: 'NFD', title: 'Q4 customer campaign — change freeze', kind: 'blackout', start: at(14, 0), hours: 24 * 14, status: 'scheduled', owner: 'approver',
      constraints: 'No planned changes to Synthesis plant. Emergency changes need Operations Manager approval.' },
    { key: 'nfd_turnaround', site: 'NFD', title: 'Annual turnaround 2026 — Synthesis plant', kind: 'shutdown', start: at(38, 6), hours: 24 * 5, status: 'scheduled', owner: 'approver',
      constraints: 'Full plant shutdown. SIS proof testing, firmware upgrades and network re-cabling permitted under permit-to-work.' },
    { key: 'ash_fl', site: 'ASH', title: 'Filtration gallery quarterly window', kind: 'maintenance', start: at(-41, 22), hours: 6, status: 'completed', owner: 'engineer2',
      constraints: 'Two filter banks minimum in service; treated water reservoir above 70 %.' },
    { key: 'ash_dst_oct', site: 'ASH', title: 'Distribution low-demand window (October)', kind: 'maintenance', start: at(-20, 0), hours: 5, status: 'completed', owner: 'engineer2',
      constraints: 'Night-time low demand only; service reservoir levels above 60 %; one duty pump always available.' },
    { key: 'ash_int_cxl', site: 'ASH', title: 'Intake RTU firmware window', kind: 'maintenance', start: at(-8, 22), hours: 6, status: 'cancelled', owner: 'engineer2',
      constraints: 'Cancelled — storm warning and high river turbidity.' },
    { key: 'ash_dst_nov', site: 'ASH', title: 'Distribution low-demand window (November)', kind: 'maintenance', start: at(6, 0), hours: 5, status: 'scheduled', owner: 'engineer2',
      constraints: 'Night-time low demand only; service reservoir levels above 60 %.' },
    { key: 'ash_winter', site: 'ASH', title: 'Winter resilience blackout', kind: 'blackout', start: at(50, 0), hours: 24 * 21, status: 'scheduled', owner: 'approver',
      constraints: 'Freeze-thaw risk period: no planned changes to distribution assets.' },
    { key: 'pks_sep', site: 'PKS', title: 'Weekend maintenance window (September)', kind: 'maintenance', start: at(-27, 5), hours: 14, status: 'completed', owner: 'admin',
      constraints: 'Both thermoformer lines stopped; palletiser cell locked out.' },
    { key: 'pks_nov', site: 'PKS', title: 'Weekend maintenance window (November)', kind: 'maintenance', start: at(12, 5), hours: 14, status: 'scheduled', owner: 'admin',
      constraints: 'Both thermoformer lines stopped; palletiser cell locked out.' },
    { key: 'pks_linec', site: 'PKS', title: 'Line C commissioning shutdown', kind: 'shutdown', start: at(16, 6), hours: 48, status: 'proposed', owner: 'admin',
      constraints: 'Hall-wide stop to integrate Line C; vendor FAT sign-off required first.' },
  ];
  const windows: Record<string, any> = {};
  for (const w of W) {
    const ends = new Date(w.start.getTime() + w.hours * 3600_000);
    const created = new Date(Math.min(w.start.getTime(), ctx.now.getTime()) - ctx.r.int(10, 40) * 86400_000).toISOString();
    const ref = await ctx.ref('MW');
    const id = await ins(ctx.db, 'maintenance_windows', {
      org_id: ctx.orgId, ref, site_id: ctx.sites[w.site].id, title: w.title, kind: w.kind, starts_at: w.start.toISOString(), ends_at: ends.toISOString(),
      production_constraints: w.constraints, status: w.status, owner_id: ctx.users[w.owner], created_at: created, updated_at: created,
    });
    windows[w.key] = { id, ref, site: w.site, kind: w.kind, status: w.status, starts: w.start.toISOString(), ends: ends.toISOString(), title: w.title };
  }
  ctx.bag.windows = windows;
}
