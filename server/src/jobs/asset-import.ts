import { loadPrincipal } from '../auth/principal.js';
import { one, q } from '../db/index.js';
import { audit, notify } from '../lib/audit.js';
import { nextRef } from '../lib/util.js';
import { createResource, getResource, updateResource } from '../resources/engine.js';
import { JobCancelled, registerJob } from './queue.js';

/**
 * Commit an asset import. Every row goes through the resource engine, so it is validated, tenant/site-checked,
 * fingerprint-reconciled and audited exactly like a manual edit. Updates never blank existing values.
 */
registerJob('asset_import', async ({ job, progress, isCancelled }) => {
  const p = job.payload as { importId: string; decisions: Record<string, 'create' | 'update' | 'skip'>; siteScope?: string[] | null };
  const auth = await loadPrincipal(job.org_id, job.user_id, p.siteScope);
  const run = await one<any>(`SELECT * FROM import_runs WHERE org_id = $1 AND id = $2`, [job.org_id, p.importId]);
  if (!run) throw Object.assign(new Error('Import not found'), { permanent: true });
  const fail = async (msg: string) => {
    await q(`UPDATE import_runs SET status = 'failed', finished_at = now() WHERE id = $1`, [run.id]);
    throw Object.assign(new Error(msg), { permanent: true });
  };
  if (!auth || !auth.permissions.has('assets:write')) return fail('The requesting user no longer has permission to import assets');
  const def = getResource('assets');
  const rows: any[] = run.preview?.rows ?? [];
  const results: { row: number; action: string; outcome: 'created' | 'updated' | 'skipped' | 'failed'; assetId?: string; ref?: string; error?: string }[] = [];
  const source = `Import — ${run.filename}`;
  let created = 0, updated = 0, failed = 0, skipped = 0;
  const started = new Date().toISOString();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const decision = p.decisions?.[String(r.row)] ?? r.action;
    if (i % 25 === 0) {
      if (await isCancelled()) {
        await q(`UPDATE import_runs SET status = 'cancelled', finished_at = now(), created_rows = $2, updated_rows = $3 WHERE id = $1`, [run.id, created, updated]);
        throw new JobCancelled();
      }
      await progress((i / Math.max(1, rows.length)) * 100, `Row ${i + 1} of ${rows.length}`);
    }
    if (decision === 'skip' || r.errors?.length) { skipped++; results.push({ row: r.row, action: 'skip', outcome: 'skipped' }); continue; }
    try {
      if (decision === 'update' && r.duplicate?.id) {
        // Only fill in what the register provides; never overwrite with blanks.
        const existing = await one<any>(`SELECT ip_addresses, mac_addresses, protocols, tags FROM assets WHERE org_id = $1 AND id = $2`, [job.org_id, r.duplicate.id]);
        const patch: Record<string, any> = {};
        for (const [k, v] of Object.entries(r.values ?? {})) {
          if (v === null || v === undefined || v === '' || r.defaulted?.includes(k)) continue;
          if (['ip_addresses', 'mac_addresses', 'protocols', 'tags'].includes(k)) patch[k] = [...new Set([...(existing?.[k] ?? []), ...(v as string[])])];
          else patch[k] = v;
        }
        const row = await updateResource(def, auth, r.duplicate.id, patch);
        await q(`INSERT INTO asset_observations (org_id, asset_id, source, attributes) VALUES ($1,$2,'import',$3)`,
          [job.org_id, row.id, JSON.stringify({ import: run.ref, file: run.filename, row: r.row, matched_by: r.duplicate.matchedBy, values: r.raw })]);
        updated++; results.push({ row: r.row, action: 'update', outcome: 'updated', assetId: row.id, ref: row.ref });
      } else {
        const v = { ...(r.values ?? {}) };
        // Documented in a register but not yet observed on the network: lower identity confidence, no last_seen.
        const row = await createResource(def, auth, {
          ...v, discovery_source: source, id_confidence: 70,
          management_status: v.owner_id && v.category_id ? 'managed' : 'unmanaged',
        });
        await q(`INSERT INTO asset_observations (org_id, asset_id, source, attributes) VALUES ($1,$2,'import',$3)`,
          [job.org_id, row.id, JSON.stringify({ import: run.ref, file: run.filename, row: r.row, values: r.raw })]);
        created++; results.push({ row: r.row, action: 'create', outcome: 'created', assetId: row.id, ref: row.ref });
      }
    } catch (e: any) {
      failed++;
      const detail = e?.details?.fields ? Object.entries(e.details.fields).map(([k, m]) => `${k}: ${m}`).join('; ') : '';
      results.push({ row: r.row, action: decision, outcome: 'failed', error: `${e?.message ?? 'Failed'}${detail ? ` (${detail})` : ''}` });
    }
  }
  const commitErrors = results.filter((x) => x.outcome === 'failed').map((x) => ({ row: x.row, field: 'commit', message: x.error, name: rows.find((r) => r.row === x.row)?.display?.name }));
  const status = failed && !created && !updated ? 'failed' : 'completed';
  await q(`UPDATE import_runs SET status = $2, created_rows = $3, updated_rows = $4, finished_at = now(),
            errors = errors || $5::jsonb, preview = jsonb_set(preview, '{results}', $6::jsonb) WHERE id = $1`,
    [run.id, status, created, updated, JSON.stringify(commitErrors), JSON.stringify(results)]);
  // Discovery job history records imports alongside passive and connector discovery.
  await q(`INSERT INTO discovery_jobs (org_id, ref, kind, status, started_at, finished_at, summary, requested_by) VALUES ($1,$2,'import',$3,$4,now(),$5,$6)`,
    [job.org_id, await nextRef(job.org_id, 'DSC'), status === 'failed' ? 'failed' : 'completed', started,
      JSON.stringify({ import: run.ref, import_id: run.id, file: run.filename, created, updated, skipped, failed }), job.user_id]);
  await audit(auth, { action: 'import_runs.complete', targetType: 'import_runs', targetId: run.id, targetLabel: run.filename, source: 'worker', changes: { created, updated, skipped, failed } });
  await notify(job.org_id, [job.user_id], {
    kind: 'import', title: `Asset import ${run.ref} ${status === 'failed' ? 'failed' : 'finished'}`,
    body: `${created} created · ${updated} updated · ${skipped} skipped · ${failed} failed`, link: `/imports/${run.id}`, severity: failed ? 'medium' : 'info',
  });
  return { created, updated, skipped, failed, importId: run.id };
});
