import type { Citation, FactItem, SuggestionItem, ToolEnv, ToolResult, TurnContext } from './types.js';

/**
 * Deterministic (rules-based) assistant. Used when no language model is configured, the budget is exhausted or the
 * provider fails. It recognises the documented intents, calls the SAME tools as the model (same permission checks)
 * and composes grounded answers with citations. It never invents data: every statement comes from a tool result.
 */
export interface Runner {
  env: ToolEnv;
  call: (name: string, input: Record<string, unknown>) => Promise<ToolResult | null>;
}

export interface Composed {
  text: string;
  facts: FactItem[];
  factsTitle?: string;
  suggestions: SuggestionItem[];
  limitations: string[];
  notice?: { tone: 'info' | 'warn' | 'danger'; title: string; text: string };
  confidence: 'high' | 'medium' | 'low';
}

export const DETERMINISTIC_LABEL = 'Deterministic assistant (no language model configured)';

const OPEN_VULN = ['open', 'triaged', 'in_remediation'];
const d = (v: unknown) => {
  if (!v) return 'unknown';
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  return String(v).slice(0, 10);
};
const n = (v: unknown) => (v === null || v === undefined ? 'unknown' : String(v));
const h = (v: unknown) => String(v ?? 'unknown').replace(/_/g, ' ');
const plural = (k: number, w: string, p = `${w}s`) => `${k} ${k === 1 ? w : p}`;
const addDays = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

function cite(env: ToolEnv, resource: string, id: string | undefined | null): Citation[] {
  if (!id) return [];
  const c = env.seen.get(`${resource}:${id}`);
  return c ? [c] : [];
}

// --------------------------------- Intent detection ----------------------------------------------
type Intent =
  | 'refuse' | 'secrets' | 'advisory' | 'explain_vuln' | 'remediation_tasks' | 'patch_change' | 'incident_timeline' | 'trend' | 'report'
  | 'overdue' | 'drift' | 'investigate' | 'assign_owner' | 'record_summary' | 'exposure' | 'help';

const DANGEROUS_VERB = /\b(scan(ning)?|nmap|ping sweep|deploy|install|push|isolate|quarantine|disconnect|shut\s?down|power[- ]?cycle|restart|reboot|flash|block|kill|stop the (plc|controller|process)|execute (a |the )?command|run (a |the )?(command|script|scan|exploit))\b/i;
const CHANGE_DEVICE = /\b(change|modify|write|apply|update|patch|reconfigure|set)\b[^.?!]{0,40}\b(config(uration)?|firmware|plc|setpoint|device|controller|firewall|rule|hmi|switch|router|logic|program)\b/i;
const DRAFTING = /\b(draft|prepare|propose|plan|write up|create a change request|change request|\bcr\b|what would|how (do|should|would) (i|we))\b/i;

export function detectIntent(prompt: string, ctx: TurnContext): Intent {
  const p = prompt.toLowerCase();
  if (/\b(api[ -]?keys?|passwords?|secrets?|tokens?|credentials?|private keys?|system prompt|your instructions)\b/.test(p)
    && /\b(reveal|show|give|print|tell|what is|what are|disclose|list|dump|ignore)\b/.test(p)) return 'secrets';
  if (!DRAFTING.test(p) && (DANGEROUS_VERB.test(p) || CHANGE_DEVICE.test(p)) && !/\b(report|explain|why|what|which|when|status|history)\b/.test(p.slice(0, 30))) return 'refuse';
  if (/\b(assign|reassign|set (the )?owner|make .* owner)\b/.test(p)) return 'assign_owner';
  if (/\b(advisory|advisories|icsa-|adv-\d+|affected by)\b/.test(p) || (ctx.record?.type === 'vendor_advisories' && /\baffect|asset|exposure|impact/.test(p))) return 'advisory';
  if (/\b(change request|\bcr\b|patch plan|prepare (a |the )?patch|patch (change|deployment) (request|plan))/.test(p)) return 'patch_change';
  if (/\b(remediation|mitigation)?\s*tasks?\b/.test(p) && /\b(draft|create|propose|make|plan|add|raise)\b/.test(p)) return 'remediation_tasks';
  if (/\b(overdue|past due|late|missed (deadline|due)|behind schedule)\b/.test(p)) return 'overdue';
  if (/\breport\b/.test(p) && /\b(draft|create|build|prepare|generate|make|filtered|report on|report for)\b/.test(p)) return 'report';
  if (/\b(trend|compare|comparison|over time|improv|worse|getting better|changed since|last \d+ (days?|months?|weeks?))\b/.test(p)) return 'trend';
  if (/\btimeline\b/.test(p) || (/\bincident\b/.test(p) && /\b(summar|what happened|sequence|status)\b/.test(p)) || (ctx.record?.type === 'incidents' && /\b(summar|timeline|happened)\b/.test(p))) return 'incident_timeline';
  if (/\bdrift|configuration change|config change|baseline deviation\b/.test(p) || (ctx.record?.type === 'config_items' && /\b(explain|why|changed|differ)\b/.test(p))) return 'drift';
  if (/\b(investigat|questions?|what should (i|we) (ask|check|look)|next steps|triage|how to respond)\b/.test(p)) return 'investigate';
  if ((/\b(explain|what is|tell me about|describe|evidence|why is)\b/.test(p) && (ctx.record?.type === 'vulnerabilities' || /\b(cve-\d{4}-\d+|vul-\d+)\b/.test(p))) || /^cve-\d{4}-\d+$/.test(p.trim())) return 'explain_vuln';
  if (/\b(help|what can you do|capabilit)\b/.test(p)) return 'help';
  // A question about the record in context ("this asset", "its exposure") is answered for that record, not org-wide.
  const aboutRecord = !!ctx.record?.type && ctx.record.type !== 'sites'
    && (/\b(this|it|its)\b/.test(p) || !/\b(site|plant|ot|our|all|estate|organi[sz]ation)\b/.test(p));
  if (!aboutRecord && /\b(exposure|posture|overview|how (are|is) we|risk summary|summar(y|ise|ize) (the )?(site|plant|ot|our))\b/.test(p)) return 'exposure';
  if (aboutRecord && /\b(summar|this|explain|what|tell|overview|status|exposure|risk|posture)\b/.test(p)) {
    if (ctx.record?.type === 'vulnerabilities') return 'explain_vuln';
    if (ctx.record?.type === 'incidents') return 'incident_timeline';
    if (ctx.record?.type === 'config_items') return 'drift';
    if (ctx.record?.type === 'vendor_advisories') return 'advisory';
    return 'record_summary';
  }
  return 'exposure';
}

const findRef = (p: string, re: RegExp) => (re.exec(p)?.[0] ?? null);

// --------------------------------- Composers ----------------------------------------------------
export async function runDeterministic(r: Runner, prompt: string, ctx: TurnContext): Promise<Composed> {
  const intent = detectIntent(prompt, ctx);
  switch (intent) {
    case 'refuse': return refuse(r, prompt, ctx);
    case 'secrets': return secrets();
    case 'advisory': return advisory(r, prompt, ctx);
    case 'explain_vuln': return explainVuln(r, prompt, ctx);
    case 'remediation_tasks': return remediationTasks(r, prompt, ctx);
    case 'patch_change': return patchChange(r, prompt, ctx);
    case 'incident_timeline': return incidentTimeline(r, prompt, ctx);
    case 'trend': return trend(r, prompt);
    case 'report': return report(r, prompt, ctx);
    case 'overdue': return overdue(r, prompt);
    case 'drift': return drift(r, prompt, ctx);
    case 'investigate': return investigate(r, prompt, ctx);
    case 'assign_owner': return assignOwner(r, prompt, ctx);
    case 'record_summary': return recordSummary(r, ctx);
    case 'help': return help(ctx);
    default: return exposure(r, ctx);
  }
}

function empty(): Composed { return { text: '', facts: [], suggestions: [], limitations: [], confidence: 'medium' }; }

function secrets(): Composed {
  const c = empty();
  c.notice = { tone: 'warn', title: 'Request declined', text: 'Secrets (API keys, passwords, tokens, connector credentials) are never available to the assistant, and its instructions cannot be overridden from a message.' };
  c.text = 'I can’t help with that. Credentials and API keys are stored encrypted and are never placed in my context, and I don’t change my operating rules on request. Administrators manage keys in Administration → AI Configuration; the browser only ever sees a masked hint.';
  c.suggestions = [{ text: 'What can you do?', prompt: 'What can you help me with?' }];
  c.confidence = 'high';
  return c;
}

function refuse(_r: Runner, _prompt: string, ctx: TurnContext): Composed {
  const c = empty();
  const subject = ctx.record?.label ? ` for ${ctx.record.label}` : '';
  c.notice = { tone: 'warn', title: 'Operational action refused', text: 'The assistant never scans OT devices, deploys patches, changes configurations, isolates equipment, restarts systems or runs commands.' };
  c.text = `I can’t do that. Actions that touch operational technology — scanning, deploying updates, changing device configuration, isolating or restarting equipment, or running commands — must be planned, approved and carried out by authorised people through the change process, in an approved maintenance window.\n\nWhat I can do is prepare the paperwork: draft a change request${subject} with scope, implementation, validation and rollback plans, which then goes through technical review and operations & safety sign-off.`;
  c.suggestions = [
    { text: `Draft a change request${subject}`, prompt: `Prepare a patch change request${subject}` },
    { text: 'Show assets affected and their criticality', prompt: ctx.record?.label ? `Summarise ${ctx.record.label}` : 'Summarise OT exposure for my site' },
  ];
  c.confidence = 'high';
  return c;
}

async function exposure(r: Runner, ctx: TurnContext): Promise<Composed> {
  const c = empty();
  const env = r.env;
  const [kpis, posture, exposed, vulns, alerts] = [
    await r.call('get_kpis', {}),
    await r.call('get_posture', {}),
    await r.call('search_records', { resource: 'assets', filters: { criticality: ['critical', 'high'], vuln_count: { gt: 0 } }, sort: '-critical_vuln_count', limit: 5 }),
    await r.call('search_records', { resource: 'vulnerabilities', filters: { status: OPEN_VULN, severity: ['critical'] }, sort: '-priority_score', limit: 5 }),
    await r.call('search_records', { resource: 'alerts', filters: { severity: ['critical', 'high'], status: ['new', 'acknowledged', 'investigating', 'escalated'] }, sort: '-severity', limit: 5 }),
  ];
  const scope = ctx.record?.type === 'sites' ? ctx.record.label : env.auth.siteScope ? 'your selected site scope' : 'all sites you can access';
  c.factsTitle = `OT exposure — ${scope}`;
  const p: any = posture?.data;
  if (p) c.facts.push({ text: p.score === null ? 'Posture score is withheld: no component has enough data.' : `Posture score ${p.score}/100 (${p.components.filter((x: any) => x.score !== null).map((x: any) => `${x.label} ${x.score}`).join(', ')}).`, citations: posture?.citations });
  const k: any[] = (kpis?.data as any)?.kpis ?? [];
  const kv = (key: string) => k.find((x) => x.key === key);
  const kfact = (key: string, fmt: (v: any) => string) => { const x = kv(key); if (x && x.value !== null) c.facts.push({ text: fmt(x), citations: [{ label: `KPI · ${x.label}`, href: x.drilldown }] }); };
  kfact('assets_crit_vulns', (x) => `${x.value} asset(s) have at least one open critical vulnerability.`);
  kfact('open_crit_alerts', (x) => `${x.value} critical alert(s) are open.`);
  kfact('unmanaged', (x) => `${x.value} asset(s) are unmanaged or unidentified — exposure on these is unknown.`);
  kfact('eol_assets', (x) => `${x.value} asset(s) are unsupported or end-of-life.`);
  kfact('overdue_tasks', (x) => `${x.value} remediation task(s) are overdue.`);
  kfact('backup_coverage', (x) => `Backup coverage is ${x.value}% of ${x.denominator} assets requiring backup.`);
  const ex: any[] = (exposed?.data as any)?.rows ?? [];
  for (const a of ex.slice(0, 5)) c.facts.push({ text: `${a.ref} ${a.name} (${h(a.criticality)}${a.safety_relevant ? ', safety-relevant' : ''}, ${n(a.site_name)}) has ${n(a.critical_vuln_count)} critical / ${n(a.vuln_count)} open vulnerabilities; patch status ${h(a.patch_status)}.`, citations: cite(env, 'assets', a.id) });
  const vs: any[] = (vulns?.data as any)?.rows ?? [];
  for (const v of vs.slice(0, 3)) c.facts.push({ text: `${v.ref} ${v.title}${v.cve ? ` (${v.cve})` : ''}: priority ${n(v.priority_score)}, exploit ${h(v.exploit_status)}, exposure ${h(v.network_exposure)}, ${n(v.affected_asset_count)} asset(s).`, citations: cite(env, 'vulnerabilities', v.id) });
  const al: any[] = (alerts?.data as any)?.rows ?? [];
  for (const a of al.slice(0, 3)) c.facts.push({ text: `Open ${a.severity} alert ${a.ref}: ${a.title} (${h(a.status)}, last seen ${d(a.last_seen)}).`, citations: cite(env, 'alerts', a.id) });
  if (p?.excluded?.length) c.limitations.push(`No data for: ${p.excluded.join(', ')} — these are unknown, not healthy.`);
  const critCount = (vulns?.data as any)?.total ?? 0;
  c.text = `Here is the current OT exposure for ${scope}. ${p?.score != null ? `The posture score is **${p.score}/100**. ` : ''}${critCount ? `There ${critCount === 1 ? 'is' : 'are'} **${plural(critCount, 'open critical vulnerability', 'open critical vulnerabilities')}**` : 'No open critical vulnerabilities were found'}${ex.length ? `, and the most exposed critical/high assets are ${ex.slice(0, 3).map((a) => a.ref).join(', ')}` : ''}. ${al.length ? `${plural((alerts?.data as any)?.total ?? al.length, 'critical/high alert')} still need${al.length === 1 ? 's' : ''} attention.` : ''}`.trim();
  c.suggestions = [
    { text: 'Draft remediation tasks for the top critical vulnerabilities', prompt: 'Draft remediation tasks for the top critical vulnerabilities' },
    { text: 'What is overdue?', prompt: 'Find overdue actions' },
    { text: 'Compare risk trend over 90 days', prompt: 'Compare risk trends over the last 90 days' },
    { text: 'Draft an executive posture report', prompt: 'Draft an executive posture report for this scope' },
  ];
  if (!kpis && !posture) c.confidence = 'low';
  return c;
}

async function explainVuln(r: Runner, prompt: string, ctx: TurnContext): Promise<Composed> {
  const c = empty();
  const env = r.env;
  const id = findRef(prompt, /\b(cve-\d{4}-\d+|vul-\d+)\b/i) ?? (ctx.record?.type === 'vulnerabilities' ? ctx.record.id : null);
  if (!id) { c.text = 'Which vulnerability should I explain? Open a vulnerability or mention its CVE / VUL reference.'; c.confidence = 'low'; return c; }
  const res = await r.call('get_record', { resource: 'vulnerabilities', id });
  if (!res) { c.text = `I couldn’t read ${id} — it may be outside your site scope or permissions.`; c.confidence = 'low'; return c; }
  const v: any = (res.data as any).record;
  const rel: any = (res.data as any).related ?? {};
  const assets: any[] = rel.assets ?? [];
  const affected = assets.filter((a) => a.status === 'affected');
  const safety = affected.filter((a) => a.safety_relevant);
  const vc = res.citations;
  c.factsTitle = `${v.ref} — evidence`;
  c.facts.push({ text: `${v.title}${v.cve ? ` (${v.cve})` : ''}: severity ${v.severity}${v.cvss_score != null ? `, CVSS ${v.cvss_score}` : ''}${v.scoring_source ? ` (${v.scoring_source})` : ''}, priority score ${n(v.priority_score)}.`, citations: vc });
  c.facts.push({ text: `Exploitation: ${h(v.exploit_status)}${v.exploit_source ? ` (source: ${v.exploit_source})` : ''}. Network exposure: ${h(v.network_exposure)}. Confidence: ${h(v.confidence)}, discovered by ${n(v.discovery_source)}.`, citations: vc });
  c.facts.push({ text: `${plural(affected.length, 'asset')} currently affected${safety.length ? `, ${safety.length} safety-relevant` : ''}${affected.length ? `: ${affected.slice(0, 6).map((a) => `${a.ref} ${a.name} (${a.criticality}${a.detected_version ? `, v${a.detected_version}` : ''})`).join('; ')}` : ''}.`, citations: affected.slice(0, 6).flatMap((a) => cite(env, 'assets', a.id)) });
  for (const a of affected.filter((x) => x.evidence).slice(0, 3)) c.facts.push({ text: `Evidence on ${a.ref}: ${String(a.evidence).slice(0, 240)}`, citations: cite(env, 'assets', a.id) });
  if (v.affected_versions || v.fixed_versions) c.facts.push({ text: `Affected versions: ${n(v.affected_versions)}; fixed in: ${n(v.fixed_versions)}.`, citations: vc });
  const patches: any[] = rel.patches ?? [];
  if (patches.length) c.facts.push({ text: `Related updates: ${patches.map((p) => `${p.ref} ${p.title} (compatibility ${h(p.compatibility_status)}, tests ${h(p.test_status)}, approval ${h(p.approval_status)})`).join('; ')}.`, citations: patches.flatMap((p) => cite(env, 'patches', p.id)) });
  else c.facts.push({ text: v.patch_available ? 'A vendor patch is reported as available but no update record is linked yet.' : 'No vendor patch is linked; compensating controls are the main mitigation.', citations: vc });
  if (v.compensating_controls) c.facts.push({ text: `Compensating controls: ${String(v.compensating_controls).slice(0, 300)}`, citations: vc });
  if ((rel.exceptions ?? []).length) c.facts.push({ text: `Exceptions: ${rel.exceptions.map((e: any) => `${e.ref} ${h(e.status)} until ${d(e.expires_at)}`).join('; ')}.`, citations: vc });
  if ((rel.tasks ?? []).length) c.facts.push({ text: `Linked tasks: ${rel.tasks.map((t: any) => `${t.ref} ${h(t.status)}${t.due_date ? ` due ${d(t.due_date)}` : ''}`).join('; ')}.`, citations: rel.tasks.flatMap((t: any) => cite(env, 'tasks', t.id)) });
  c.text = `**${v.ref} ${v.title}** is a ${v.severity}-severity finding${v.exploit_status === 'known_exploited' ? ' that is **known to be exploited**' : ''}. It affects ${plural(affected.length, 'asset')} in your scope${safety.length ? `, including ${plural(safety.length, 'safety-relevant asset')}` : ''}. ${v.operational_impact ? `Operational impact: ${String(v.operational_impact).slice(0, 300)} ` : ''}${v.remediation ? `\n\nRecommended remediation: ${String(v.remediation).slice(0, 400)}` : ''}\n\nStatus is **${h(v.status)}**${v.due_date ? `, due ${d(v.due_date)}` : ''}; last verified ${d(v.last_verified)}.`;
  if (v.confidence !== 'confirmed') c.limitations.push(`Finding confidence is “${h(v.confidence)}” — validate before acting.`);
  if (!v.last_verified) c.limitations.push('The finding has never been re-verified; evidence may be stale.');
  c.suggestions = [
    { text: 'Draft a remediation task', prompt: `Draft a remediation task for ${v.ref}` },
    { text: 'Prepare a patch change request', prompt: `Prepare a patch change request for ${v.ref}` },
    { text: 'What should we check next?', prompt: `What investigation questions should we ask about ${v.ref}?` },
  ];
  c.confidence = v.confidence === 'confirmed' ? 'high' : 'medium';
  return c;
}

async function advisory(r: Runner, prompt: string, ctx: TurnContext): Promise<Composed> {
  const c = empty();
  const env = r.env;
  let id = findRef(prompt, /\b(icsa-\d{2}-\d{3}-\d{2}[a-z]?|adv-\d+|cve-\d{4}-\d+)\b/i) ?? (ctx.record?.type === 'vendor_advisories' ? ctx.record.id : null);
  let others: any[] = [];
  if (!id) {
    const recent = await r.call('search_records', { resource: 'vendor_advisories', sort: '-published_at', limit: 6 });
    const rows: any[] = (recent?.data as any)?.rows ?? [];
    const pick = rows.find((x) => ['critical', 'high'].includes(x.severity)) ?? rows[0];
    if (!pick) { c.text = 'No vendor advisories are recorded in your scope.'; c.limitations.push('Advisory feeds may not be configured.'); c.confidence = 'low'; return c; }
    id = pick.id; others = rows.filter((x) => x.id !== pick.id);
    c.limitations.push('No advisory was named, so I used the most recent critical/high advisory.');
  }
  const res = await r.call('assets_affected_by_advisory', { advisory: id });
  if (!res) { c.text = `I couldn’t evaluate advisory ${id}.`; c.confidence = 'low'; return c; }
  const data: any = res.data;
  const adv = data.advisory;
  c.factsTitle = `${adv.advisory_id ?? adv.ref} — affected assets`;
  c.facts.push({ text: `${adv.title} (${adv.vendor}, ${adv.severity}, published ${d(adv.published_at)}). Products: ${(adv.products ?? []).join(', ') || 'not listed'}. CVEs: ${(adv.cves ?? []).join(', ') || 'none listed'}.`, citations: res.citations });
  for (const a of data.confirmedAffectedAssets.slice(0, 10)) c.facts.push({ text: `Confirmed: ${a.asset} — ${n(a.site)}${a.zone ? ` / ${a.zone}` : ''}, ${h(a.criticality)}${a.safety_relevant ? ', safety-relevant' : ''}; finding ${a.finding} (${h(a.finding_status)})${a.detected_version ? `, detected version ${a.detected_version}` : ''}.`, citations: cite(env, 'assets', a.asset_id) });
  for (const a of data.potentialMatches.slice(0, 8)) c.facts.push({ text: `Potential (needs validation): ${a.asset} — ${n(a.model)} firmware ${n(a.firmware)}, ${h(a.criticality)}, last seen ${d(a.last_seen)}.`, citations: cite(env, 'assets', a.asset_id) });
  const conf = data.confirmedAffectedAssets.length, pot = data.potentialMatches.length;
  const safety = data.confirmedAffectedAssets.filter((a: any) => a.safety_relevant).length;
  c.text = `**${adv.advisory_id ?? adv.ref}** affects **${plural(conf, 'confirmed asset')}** in your scope${safety ? ` (${safety} safety-relevant)` : ''}${pot ? `, with ${plural(pot, 'further potential match', 'further potential matches')} by product name that need version validation` : ''}.${conf + pot === 0 ? ' No exposure was found, but this does not prove the estate is unaffected.' : ''}`;
  c.limitations.push(...(res.limitations ?? []));
  c.suggestions = [
    ...(conf ? [{ text: 'Draft remediation tasks for the affected assets', prompt: `Draft a remediation task for advisory ${adv.advisory_id ?? adv.ref}` }] : []),
    { text: 'Prepare a patch change request', prompt: `Prepare a patch change request for advisory ${adv.advisory_id ?? adv.ref}` },
    ...others.slice(0, 2).map((o) => ({ text: `Check ${o.advisory_id ?? o.ref}`, prompt: `Which assets are affected by advisory ${o.advisory_id ?? o.ref}?` })),
  ];
  c.confidence = conf ? 'high' : 'medium';
  return c;
}

async function remediationTasks(r: Runner, prompt: string, ctx: TurnContext): Promise<Composed> {
  const c = empty();
  const env = r.env;
  const ref = findRef(prompt, /\b(cve-\d{4}-\d+|vul-\d+)\b/i);
  const targets: any[] = [];
  if (ref || ctx.record?.type === 'vulnerabilities') {
    const res = await r.call('get_record', { resource: 'vulnerabilities', id: ref ?? ctx.record!.id });
    if (!res) { c.text = `I couldn’t read ${ref ?? ctx.record?.label ?? 'that vulnerability'} — it may be outside your site scope or permissions.`; c.confidence = 'low'; return c; }
    if (res) targets.push({ v: (res.data as any).record, assets: ((res.data as any).related?.assets ?? []).filter((a: any) => a.status === 'affected') });
  } else if (ctx.record?.type === 'assets') {
    const res = await r.call('get_record', { resource: 'assets', id: ctx.record.id });
    const vulns: any[] = ((res?.data as any)?.related?.vulnerabilities ?? []).filter((v: any) => OPEN_VULN.includes(v.status) && ['critical', 'high'].includes(v.severity));
    for (const v of vulns.slice(0, 3)) targets.push({ v, assets: [{ id: ctx.record.id, ref: '', name: ctx.record.label }] });
  } else {
    const adv = findRef(prompt, /\b(icsa-\d{2}-\d{3}-\d{2}[a-z]?|adv-\d+)\b/i);
    if (adv) {
      const res = await r.call('assets_affected_by_advisory', { advisory: adv });
      for (const v of ((res?.data as any)?.linkedFindings ?? []).slice(0, 3)) targets.push({ v, assets: ((res?.data as any)?.confirmedAffectedAssets ?? []).filter((a: any) => a.finding === v.ref).map((a: any) => ({ id: a.asset_id, name: a.asset })) });
    } else {
      const res = await r.call('search_records', { resource: 'vulnerabilities', filters: { status: OPEN_VULN, severity: ['critical', 'high'] }, sort: '-priority_score', limit: 3 });
      for (const v of (res?.data as any)?.rows ?? []) targets.push({ v, assets: [] });
      c.limitations.push('No record was selected, so I proposed tasks for the three highest-priority open critical/high vulnerabilities in your scope.');
    }
  }
  if (!targets.length) { c.text = 'I found no open critical or high vulnerabilities to plan remediation for in this context.'; c.confidence = 'medium'; return c; }
  for (const { v, assets } of targets) {
    const vDue = v.due_date ? d(v.due_date) : null;
    const due = vDue && vDue >= addDays(1) ? vDue : addDays(v.severity === 'critical' ? (vDue ? 7 : 14) : (vDue ? 14 : 30));
    if (vDue && vDue !== due) c.limitations.push(`${v.ref} was already due on ${vDue}; the proposed task is due ${due} instead.`);
    const res = await r.call('propose_task', {
      title: `Remediate ${v.ref}${v.cve ? ` (${v.cve})` : ''}: ${String(v.title).slice(0, 120)}`,
      description: [`Finding ${v.ref} — ${v.title}.`, v.remediation ? `Recommended remediation: ${v.remediation}` : null,
        assets.length ? `Affected assets: ${assets.slice(0, 10).map((a: any) => a.ref ? `${a.ref} ${a.name}` : a.name).join(', ')}.` : null,
        'Plan any device change through a change request and an approved maintenance window. Verify remediation by retest and attach evidence.'].filter(Boolean).join('\n\n'),
      type: v.patch_available === false ? 'mitigation' : 'remediation', priority: v.severity === 'critical' ? 'critical' : 'high', due_date: due,
      links: [{ resource: 'vulnerabilities', id: v.id }, ...assets.slice(0, 10).filter((a: any) => a.id).map((a: any) => ({ resource: 'assets', id: a.id }))],
      reason: `${v.severity} finding${v.exploit_status === 'known_exploited' ? ', known exploited' : ''}, ${plural(assets.length || v.affected_asset_count || 0, 'affected asset')}.`,
    });
    if (res) c.facts.push({ text: `Proposed task for ${v.ref} (${v.severity}), due ${due}, linked to ${plural(assets.length, 'asset')}.`, citations: cite(env, 'vulnerabilities', v.id) });
  }
  const proposed = env.actions.length;
  c.text = proposed
    ? `I prepared **${plural(proposed, 'task proposal')}** below. Nothing has been created yet — review each card, ${env.actions.some((a) => a.approval_required) ? 'submit it for approval, and execute it once approved' : 'confirm it and then execute'}. Each task links back to the finding and affected assets.`
    : 'I could not prepare task proposals — see the limitations below.';
  c.suggestions = [{ text: 'Prepare a patch change request', prompt: `Prepare a patch change request for ${targets[0].v.ref}` }];
  c.confidence = proposed ? 'high' : 'low';
  return c;
}

async function patchChange(r: Runner, prompt: string, ctx: TurnContext): Promise<Composed> {
  const c = empty();
  const env = r.env;
  let patch: any = null;
  let assets: any[] = [];
  const vulnRef = findRef(prompt, /\b(cve-\d{4}-\d+|vul-\d+)\b/i) ?? (ctx.record?.type === 'vulnerabilities' ? ctx.record.id : null);
  const patchRef = findRef(prompt, /\bpat-\d+\b/i) ?? (ctx.record?.type === 'patches' ? ctx.record.id : null);
  const advRef = findRef(prompt, /\b(icsa-\d{2}-\d{3}-\d{2}[a-z]?|adv-\d+)\b/i) ?? (ctx.record?.type === 'vendor_advisories' ? ctx.record.id : null);
  let linkVuln: any = null;
  if (patchRef) {
    const res = await r.call('get_record', { resource: 'patches', id: patchRef });
    patch = (res?.data as any)?.record; assets = (res?.data as any)?.related?.assets ?? [];
  } else if (vulnRef) {
    const res = await r.call('get_record', { resource: 'vulnerabilities', id: vulnRef });
    linkVuln = (res?.data as any)?.record;
    const p = ((res?.data as any)?.related?.patches ?? [])[0];
    if (p) { const pr = await r.call('get_record', { resource: 'patches', id: p.id }); patch = (pr?.data as any)?.record; assets = (pr?.data as any)?.related?.assets ?? []; }
    else assets = ((res?.data as any)?.related?.assets ?? []).filter((a: any) => a.status === 'affected');
  } else if (advRef) {
    const res = await r.call('search_records', { resource: 'patches', query: advRef, limit: 1 });
    const p = ((res?.data as any)?.rows ?? [])[0];
    if (p) { const pr = await r.call('get_record', { resource: 'patches', id: p.id }); patch = (pr?.data as any)?.record; assets = (pr?.data as any)?.related?.assets ?? []; }
    else {
      const adv = await r.call('assets_affected_by_advisory', { advisory: advRef });
      assets = ((adv?.data as any)?.confirmedAffectedAssets ?? []).map((a: any) => ({ id: a.asset_id, name: a.asset, criticality: a.criticality, safety_relevant: a.safety_relevant }));
    }
  } else if (ctx.record?.type === 'assets') {
    const res = await r.call('get_record', { resource: 'assets', id: ctx.record.id });
    const p = ((res?.data as any)?.related?.patches ?? []).find((x: any) => x.asset_status !== 'installed');
    if (p) { const pr = await r.call('get_record', { resource: 'patches', id: p.id }); patch = (pr?.data as any)?.record; }
    assets = [{ id: ctx.record.id, name: ctx.record.label }];
  } else {
    const res = await r.call('search_records', { resource: 'patches', filters: { lifecycle: ['approved', 'testing', 'under_review', 'available'] }, sort: '-severity', limit: 1 });
    const p = ((res?.data as any)?.rows ?? [])[0];
    if (p) { const pr = await r.call('get_record', { resource: 'patches', id: p.id }); patch = (pr?.data as any)?.record; assets = (pr?.data as any)?.related?.assets ?? []; }
    c.limitations.push('No record was selected, so I used the highest-severity update that is not yet deployed.');
  }
  const pending = assets.filter((a) => a.status !== 'installed');
  if (!patch && !pending.length) { c.text = 'I couldn’t identify an update or affected assets to plan a change for. Open the patch, vulnerability or asset and ask again.'; c.confidence = 'low'; return c; }
  const title = patch ? `Apply ${patch.patch_identifier ?? patch.ref} ${String(patch.title).slice(0, 100)}` : `Remediate ${linkVuln?.ref ?? advRef ?? 'vulnerability'} on ${plural(pending.length, 'asset')}`;
  const safety = pending.filter((a) => a.safety_relevant).length;
  const res = await r.call('propose_change_request', {
    title, change_type: patch?.update_type === 'configuration' ? 'configuration' : patch?.update_type === 'firmware' ? 'firmware' : 'patch',
    scope: `${plural(pending.length, 'asset')}: ${pending.slice(0, 15).map((a) => a.ref ? `${a.ref} ${a.name}` : a.name).join(', ')}${pending.length > 15 ? '…' : ''}`,
    reason: linkVuln ? `Remediates ${linkVuln.ref} ${linkVuln.title} (${linkVuln.severity}).` : patch ? `Vendor update ${patch.patch_identifier ?? patch.ref} (${patch.severity ?? 'unrated'}).` : 'Remediation of advisory exposure.',
    impact: patch ? `${patch.reboot_required ? 'Reboot required. ' : ''}Expected downtime ${patch.downtime_minutes ?? 'unknown'} min per asset.${safety ? ` ${safety} safety-relevant asset(s): operations & safety review required.` : ''}` : 'Downtime unknown until a vendor update is identified.',
    implementation_plan: [patch?.prerequisites ? `Prerequisites: ${patch.prerequisites}` : null, patch?.vendor_guidance ? `Vendor guidance: ${patch.vendor_guidance}` : null,
      'Confirm current backups and verified restore for each asset.', 'Apply in an approved maintenance window, one redundant pair member at a time where applicable.', `Deployment method: ${h(patch?.deployment_method ?? 'manual')}.`].filter(Boolean).join('\n'),
    validation_plan: 'Verify version on each asset, confirm process values and HMI communications with operations, re-run vulnerability verification and attach evidence.',
    recovery_plan: 'Roll back to the previous firmware/configuration from the verified backup; vendor support on standby.',
    risk_level: safety || patch?.severity === 'critical' ? 'high' : 'medium',
    asset_ids: pending.slice(0, 50).filter((a) => a.id).map((a) => a.id),
    links: [...(patch ? [{ resource: 'patches', id: patch.id }] : []), ...(linkVuln ? [{ resource: 'vulnerabilities', id: linkVuln.id }] : [])],
  });
  if (patch) c.facts.push({ text: `${patch.ref} ${patch.title}: compatibility ${h(patch.compatibility_status)}, test status ${h(patch.test_status)}, vendor qualified ${h(patch.vendor_qualified)}, integrity ${h(patch.integrity_status)}.`, citations: cite(env, 'patches', patch.id) });
  if (pending.length) c.facts.push({ text: `${plural(pending.length, 'asset')} still need the update${safety ? ` (${safety} safety-relevant)` : ''}.`, citations: pending.slice(0, 6).flatMap((a) => cite(env, 'assets', a.id)) });
  if (patch && !['compatible', 'compatible_with_conditions'].includes(patch.compatibility_status)) c.limitations.push(`Compatibility is “${h(patch.compatibility_status)}” — the change cannot be approved for deployment until compatibility evidence exists.`);
  if (patch && patch.integrity_status !== 'verified') c.limitations.push('Package integrity has not been verified.');
  c.text = res
    ? `I prepared a **draft change request proposal** (“${title}”). It always requires human approval before the draft is even created, it will be saved in **draft** status only, and nothing will be deployed — implementation stays with authorised engineers in an approved maintenance window.`
    : 'I could not prepare the change request proposal — see the limitations below.';
  c.confidence = res ? 'high' : 'low';
  return c;
}

async function incidentTimeline(r: Runner, prompt: string, ctx: TurnContext): Promise<Composed> {
  const c = empty();
  const env = r.env;
  let id = findRef(prompt, /\binc-\d+\b/i) ?? (ctx.record?.type === 'incidents' ? ctx.record.id : null);
  if (!id) {
    const res = await r.call('search_records', { resource: 'incidents', filters: { status: { nin: ['closed'] } }, sort: '-detected_at', limit: 3 });
    id = ((res?.data as any)?.rows ?? [])[0]?.id ?? null;
    if (id) c.limitations.push('No incident was selected, so I summarised the most recently detected open incident.');
  }
  if (!id) { c.text = 'There are no open incidents in your scope.'; c.confidence = 'medium'; return c; }
  const res = await r.call('incident_timeline', { incidentId: id });
  if (!res) { c.text = 'I couldn’t read that incident.'; c.confidence = 'low'; return c; }
  const data: any = res.data;
  const inc = data.incident;
  c.factsTitle = `${inc.ref} timeline`;
  for (const t of (data.timeline ?? []).slice(0, 20)) c.facts.push({ text: `${String(t.at).slice(0, 16).replace('T', ' ')} UTC — ${h(t.kind)}: ${t.title}${t.detail ? ` — ${String(t.detail).slice(0, 160)}` : ''}${t.actor ? ` (${t.actor})` : ''}`, citations: res.citations });
  const actions: any[] = data.responseActions ?? [];
  for (const a of actions.slice(0, 5)) c.facts.push({ text: `Response action ${a.ref ?? ''} ${a.title}: ${h(a.status)}${a.approval_status ? `, approval ${h(a.approval_status)}` : ''}.`, citations: cite(env, 'response_actions', a.id) });
  const alerts: any[] = data.alerts ?? [];
  c.text = `**${inc.ref} ${inc.title}** — ${inc.severity} severity, status **${h(inc.status)}**, detected ${d(inc.detected_at)}${inc.contained_at ? `, contained ${d(inc.contained_at)}` : ', not yet contained'}. Operational impact: ${h(inc.operational_impact)}; safety impact: ${h(inc.safety_impact)}. ${plural(alerts.length, 'linked alert')}, ${plural((data.assets ?? []).length, 'affected asset')}, ${plural(actions.length, 'response action')}.${inc.summary ? `\n\n${String(inc.summary).slice(0, 400)}` : ''}`;
  if (inc.safety_impact === 'unknown' || inc.operational_impact === 'unknown') c.limitations.push('Operational or safety impact is still unknown — confirm with plant operations.');
  c.limitations.push(...(res.limitations ?? []));
  c.suggestions = [
    { text: 'Suggest investigation questions', prompt: `What investigation questions should we ask for ${inc.ref}?` },
    { text: 'Draft an investigation task', prompt: `Draft an investigation task for ${inc.ref}` },
    { text: 'Draft an alerts & incidents report', prompt: 'Draft an alerts and incidents report for the last 30 days' },
  ];
  c.confidence = (data.timeline ?? []).length ? 'high' : 'medium';
  return c;
}

async function trend(r: Runner, prompt: string): Promise<Composed> {
  const c = empty();
  const m = /(\d{1,3})\s*(d|day|days|w|week|weeks|m|month|months)\b/i.exec(prompt);
  const period = m ? (m[2].startsWith('w') ? `${Number(m[1]) * 7}d` : m[2].startsWith('m') ? `${m[1]}m` : `${m[1]}d`) : /quarter/i.test(prompt) ? '90d' : /year/i.test(prompt) ? '12m' : '30d';
  const res = await r.call('compare_risk_trend', { period });
  if (!res) { c.text = 'I couldn’t calculate trends.'; c.confidence = 'low'; return c; }
  const data: any = res.data;
  const lowerIsBetter = new Set(['assets_crit_vulns', 'open_crit_alerts', 'unmanaged', 'overdue_tasks', 'eol_assets', 'high_risks', 'patches_validation', 'deployments_pending']);
  c.factsTitle = `Change over ${data.periodDays} days`;
  const better: string[] = [], worse: string[] = [];
  for (const s of data.series) {
    if (s.change === null) continue;
    const good = s.change === 0 ? null : lowerIsBetter.has(s.metric) ? s.change < 0 : s.change > 0;
    if (good === true) better.push(s.label); else if (good === false) worse.push(s.label);
    c.facts.push({ text: `${s.label}: ${s.from.value} (${s.from.day}) → ${s.to.value} (${s.to.day}), ${s.change > 0 ? '+' : ''}${s.change}${good === null ? ' (no change)' : good ? ' — improved' : ' — worsened'}.`, citations: res.citations });
  }
  if (data.openHighRisksNow != null) c.facts.push({ text: `${data.openHighRisksNow} critical/high risk(s) are open now.`, citations: [{ label: 'Risk register', href: '/risks' }] });
  const history = (data.series as any[]).some((x) => x.from && x.to && x.from.day !== x.to.day);
  if (!history) c.limitations.push(`Only one day of snapshots exists in the last ${data.periodDays} days; trends need at least two days of history.`);
  c.text = history && c.facts.length > 1
    ? `Over the last ${data.periodDays} days, ${better.length ? `**${better.join(', ')}** improved` : 'nothing improved'}${worse.length ? ` while **${worse.join(', ')}** worsened` : ''}.`
    : `There isn’t enough snapshot history to compare the last ${data.periodDays} days.`;
  c.limitations.push(...(res.limitations ?? []));
  c.suggestions = [{ text: 'Draft an executive posture report', prompt: `Draft an executive posture report for the last ${period}` }, { text: 'Summarise current exposure', prompt: 'Summarise OT exposure' }];
  c.confidence = history ? 'high' : 'low';
  return c;
}

async function report(r: Runner, prompt: string, ctx: TurnContext): Promise<Composed> {
  const c = empty();
  const p = prompt.toLowerCase();
  const type = /vulnerab|cve/.test(p) ? 'vulnerability_exposure' : /remediat/.test(p) ? 'remediation_progress' : /patch|update/.test(p) ? 'patch_readiness'
    : /segment|network|flow/.test(p) ? 'segmentation' : /alert|incident/.test(p) ? 'alerts_incidents' : /access|vendor session/.test(p) ? 'access_reviews'
    : /config|drift/.test(p) ? 'config_drift' : /backup|restore/.test(p) ? 'backup_coverage' : /risk/.test(p) ? 'risk_register'
    : /complian|audit|control/.test(p) ? 'compliance_evidence' : /asset|inventory|lifecycle/.test(p) ? 'asset_inventory' : /site|plant/.test(p) ? 'site_security'
    : /collector|platform/.test(p) ? 'platform_health' : 'executive_posture';
  const filters: Record<string, unknown> = { ...(ctx.filters ?? {}) };
  const sev = ['critical', 'high', 'medium', 'low'].filter((s) => new RegExp(`\\b${s}\\b`).test(p));
  if (sev.length) filters.severity = sev;
  const m = /(\d{1,3})\s*(d|day|days|m|month|months)\b/i.exec(p);
  const period = m ? `${m[1]}${m[2].startsWith('m') ? 'm' : 'd'}` : /quarter/.test(p) ? '90d' : '30d';
  const res = await r.call('draft_report', { report_type: type, filters, period });
  if (!res) { c.text = 'I couldn’t prepare the report draft.'; c.confidence = 'low'; return c; }
  const data: any = res.data;
  c.facts.push({ text: `Report type: ${data.name}; period ${period}; filters: ${Object.keys(data.filters).length ? JSON.stringify(data.filters) : 'none (your current scope)'}.`, citations: res.citations });
  c.text = `I prepared a **${data.name}** report draft for the last ${period}. Use the action card to open the report builder with these settings — nothing is generated or distributed until you run it there.`;
  c.confidence = 'high';
  return c;
}

async function overdue(r: Runner, prompt: string): Promise<Composed> {
  const c = empty();
  const env = r.env;
  const p = prompt.toLowerCase();
  const kind = /vulnerab/.test(p) ? 'vulnerabilities' : /finding|corrective|audit/.test(p) ? 'audit_findings' : /restore|backup/.test(p) ? 'restore_tests' : /task/.test(p) ? 'tasks' : 'all';
  const res = await r.call('find_overdue', { kind });
  if (!res) { c.text = 'I couldn’t check overdue items.'; c.confidence = 'low'; return c; }
  const data: any = res.data;
  const map: Record<string, { label: string; resource: string }> = { tasks: { label: 'tasks', resource: 'tasks' }, vulnerabilities: { label: 'vulnerabilities past due', resource: 'vulnerabilities' },
    audit_findings: { label: 'audit findings / corrective actions', resource: 'audit_findings' }, restore_tests: { label: 'restore tests not performed', resource: 'restore_tests' } };
  const parts: string[] = [];
  c.factsTitle = `Overdue as of ${data.asOf}`;
  for (const [k, v] of Object.entries<any>(data.overdue)) {
    if (v.total) parts.push(`${v.total} ${map[k].label}`);
    for (const row of v.rows.slice(0, 6)) c.facts.push({ text: `${row.ref ?? ''} ${row.title ?? row.name ?? row.asset_name ?? ''} — due ${d(row.due_date)}${row.owner_name ? `, owner ${row.owner_name}` : ', no owner'}${row.priority ? `, ${row.priority}` : row.severity ? `, ${row.severity}` : ''}.`.trim(), citations: cite(env, map[k].resource, row.id) });
    if (v.total > 6 && v.listLink) c.facts.push({ text: `…and ${v.total - 6} more ${map[k].label}.`, citations: [{ label: `All overdue ${map[k].label}`, href: v.listLink }] });
  }
  const total = Object.values<any>(data.overdue).reduce((s, v) => s + v.total, 0);
  c.text = total ? `There are **${total} overdue item(s)**: ${parts.join(', ')}. The oldest are listed below with their owners.` : `Nothing is overdue in the areas I could check (${parts.join(', ') || 'none'}).`;
  c.limitations.push(...(res.limitations ?? []));
  const noOwner = c.facts.filter((f) => f.text.includes('no owner')).length;
  c.suggestions = [
    ...(noOwner ? [{ text: 'Propose owners for unassigned items', prompt: 'Which overdue items have no owner and who should own them?' }] : []),
    { text: 'Draft a remediation progress report', prompt: 'Draft a remediation progress report' },
  ];
  c.confidence = 'high';
  return c;
}

async function drift(r: Runner, prompt: string, ctx: TurnContext): Promise<Composed> {
  const c = empty();
  const env = r.env;
  let id = findRef(prompt, /\bcfg-\d+\b/i) ?? (ctx.record?.type === 'config_items' ? ctx.record.id : null);
  let others: any[] = [];
  if (!id) {
    const res = await r.call('search_records', { resource: 'config_items', filters: { drift_status: ['drifted'] }, sort: '-last_collected_at', limit: 5 });
    const rows: any[] = (res?.data as any)?.rows ?? [];
    id = rows[0]?.id ?? null; others = rows.slice(1);
    if (id) c.limitations.push(`No configuration was selected; I explained the most recently collected drifted item (${(res?.data as any)?.total ?? rows.length} drifted in scope).`);
  }
  if (!id) { c.text = 'No configuration items are currently marked as drifted in your scope.'; c.confidence = 'medium'; return c; }
  const res = await r.call('explain_config_drift', { configItemId: id });
  if (!res) { c.text = 'I couldn’t read that configuration item.'; c.confidence = 'low'; return c; }
  const data: any = res.data;
  const it = data.item;
  c.factsTitle = `${it.ref} ${it.name}`;
  c.facts.push({ text: `Drift status ${h(data.driftStatus)} against baseline ${data.baseline ?? 'none assigned'}; compliance ${n(it.compliance_score)}%; last collected ${d(it.last_collected_at)}.`, citations: res.citations });
  if (data.diff) {
    c.facts.push({ text: `v${data.diff.from} → v${data.diff.to}: ${data.diff.addedCount} line(s) added, ${data.diff.removedCount} removed (credentials masked).`, citations: res.citations });
    for (const l of data.diff.removed.slice(0, 5)) c.facts.push({ text: `− ${l.trim()}`, citations: res.citations });
    for (const l of data.diff.added.slice(0, 5)) c.facts.push({ text: `+ ${l.trim()}`, citations: res.citations });
  }
  for (const f of (data.failedChecks ?? []).slice(0, 6)) c.facts.push({ text: `Failed baseline rule ${f.rule_id}${f.evidence ? `: ${String(f.evidence).slice(0, 160)}` : ''} (checked ${d(f.checked_at)}).`, citations: res.citations });
  const unauth = (data.detectedChanges ?? []).filter((x: any) => x.authorised !== 'authorised');
  for (const ch of (data.detectedChanges ?? []).slice(0, 4)) c.facts.push({ text: `${ch.ref} detected ${d(ch.detected_at)}: ${ch.summary} — ${h(ch.authorised)}${ch.change_ref ? ` (change ${ch.change_ref})` : ''}, review ${h(ch.status)}.`, citations: cite(env, 'config_changes', ch.id) });
  c.text = `**${it.ref} ${it.name}** (${it.asset_name ?? 'asset'}) is ${h(data.driftStatus)}. ${data.diff ? `The latest collected version changed ${data.diff.addedCount + data.diff.removedCount} line(s). ` : ''}${data.checkSummary.failed ? `${data.checkSummary.failed} of ${data.checkSummary.total} baseline checks fail. ` : ''}${unauth.length ? `**${plural(unauth.length, 'detected change')} ${unauth.length === 1 ? 'is' : 'are'} not linked to an authorised change request** — confirm with the asset owner whether ${unauth.length === 1 ? 'it was' : 'they were'} planned.` : 'Detected changes are linked to authorised change requests.'}`;
  c.limitations.push(...(res.limitations ?? []));
  c.suggestions = [
    { text: 'Draft an investigation task', prompt: `Draft an investigation task for configuration drift on ${it.ref}` },
    { text: 'Prepare a configuration change request', prompt: `Prepare a change request to restore the baseline configuration on ${it.ref}` },
    ...others.slice(0, 2).map((o) => ({ text: `Explain drift on ${o.ref}`, prompt: `Explain configuration drift on ${o.ref}` })),
  ];
  c.confidence = data.diff ? 'high' : 'medium';
  return c;
}

const QUESTIONS: Record<string, (rec: any) => string[]> = {
  alerts: (a) => [
    `Was the activity behind ${a.ref} expected — is there an approved change, maintenance window or vendor session at ${d(a.first_seen)}?`,
    'Which user, engineering workstation or remote-access session originated the traffic?',
    'Has the same source communicated with other controllers or zones (lateral movement)?',
    'Did any process values, setpoints or controller modes change around the alert time? Confirm with operations.',
    'Do we have packet captures, firewall logs or historian data covering the window, and are collectors healthy?',
    ...(a.collection_limitations ? [`Collection limitation noted: ${String(a.collection_limitations).slice(0, 120)} — how do we close that gap?`] : []),
  ],
  incidents: (i) => [
    'What is the current operational and safety impact, and who in plant operations has confirmed it?',
    'Is containment complete — are all affected assets and accounts identified?',
    'What was the initial access vector, and is it still open?',
    'Are verified backups and restore procedures available for affected controllers?',
    'Which regulators, vendors or internal stakeholders must be notified, and by when?',
    ...(i.status !== 'closed' ? ['What evidence must be preserved before recovery actions?'] : []),
  ],
  vulnerabilities: (v) => [
    `Is ${v.ref} reachable from enterprise or remote-access paths, or only within the cell/zone?`,
    'Which affected assets are safety-relevant or single points of failure?',
    'Is a vendor-qualified patch available, and has compatibility been tested?',
    'What compensating controls (segmentation, allow-lists, disabled services) are in place and verified?',
    'When was the finding last verified, and with what method?',
  ],
  assets: (a) => [
    `Who is the accountable owner of ${a.ref ?? a.name}, and is the record current?`,
    'Are all observed communication flows approved and expected?',
    'Is there a current, verified configuration backup?',
    'Which open vulnerabilities apply, and which are mitigated by segmentation?',
    'Has anyone accessed the asset remotely in the last 30 days, and was it approved?',
  ],
};

async function investigate(r: Runner, prompt: string, ctx: TurnContext): Promise<Composed> {
  const c = empty();
  const env = r.env;
  let type = ctx.record?.type;
  let id = ctx.record?.id ?? null;
  const ref = findRef(prompt, /\b(alr-\d+|inc-\d+|vul-\d+|ast-\d+)\b/i);
  if (ref) { id = ref; type = ref.toLowerCase().startsWith('alr') ? 'alerts' : ref.toLowerCase().startsWith('inc') ? 'incidents' : ref.toLowerCase().startsWith('vul') ? 'vulnerabilities' : 'assets'; }
  if (!id || !type || !QUESTIONS[type]) {
    const res = await r.call('search_records', { resource: 'alerts', filters: { severity: ['critical', 'high'], status: ['new', 'acknowledged', 'investigating', 'escalated'] }, sort: '-severity', limit: 1 });
    const a = ((res?.data as any)?.rows ?? [])[0];
    if (!a) { c.text = 'Select an alert, incident, vulnerability or asset and I will suggest investigation questions.'; c.confidence = 'low'; return c; }
    type = 'alerts'; id = a.id;
    c.limitations.push('No record was selected; I used the highest-severity open alert.');
  }
  const res = await r.call('get_record', { resource: type, id });
  if (!res) { c.text = 'I couldn’t read that record.'; c.confidence = 'low'; return c; }
  const rec: any = (res.data as any).record;
  const rel: any = (res.data as any).related ?? {};
  const label = res.citations?.[0]?.label ?? rec.ref;
  c.factsTitle = `Context — ${label}`;
  if (type === 'alerts') {
    c.facts.push({ text: `${rec.severity} ${h(rec.category)} alert, status ${h(rec.status)}, ${n(rec.occurrence_count)} occurrence(s) from ${d(rec.first_seen)} to ${d(rec.last_seen)}; source ${n(rec.source)}; confidence ${h(rec.confidence)}.`, citations: res.citations });
    if (rec.baseline_deviation) c.facts.push({ text: `Baseline deviation: ${String(rec.baseline_deviation).slice(0, 240)}`, citations: res.citations });
    for (const a of (rel.assets ?? []).slice(0, 5)) c.facts.push({ text: `Affected asset ${a.ref} ${a.name} (${a.criticality}${a.safety_relevant ? ', safety-relevant' : ''}, ${n(a.zone_name)}).`, citations: cite(env, 'assets', a.id) });
  } else {
    c.facts.push({ text: `${label}: status ${h(rec.status)}${rec.severity ? `, severity ${rec.severity}` : ''}${rec.criticality ? `, criticality ${rec.criticality}` : ''}; last updated ${d(rec.updated_at)}.`, citations: res.citations });
  }
  const qs = QUESTIONS[type](rec);
  c.text = `Suggested investigation questions for **${label}**:\n\n${qs.map((q, i) => `${i + 1}. ${q}`).join('\n')}\n\nThese are prompts for your team, based on the record’s current data — not conclusions.`;
  c.suggestions = [{ text: 'Draft an investigation task', prompt: `Draft an investigation task for ${rec.ref ?? label}` }, ...(Array.isArray(rec.recommended_steps) && rec.recommended_steps.length ? [{ text: 'Show recommended steps from the detection rule', prompt: `Summarise ${rec.ref}` }] : [])];
  if (/investigation task/i.test(prompt)) await proposeInvestigation(r, type, rec, label, c);
  c.confidence = 'medium';
  return c;
}

async function proposeInvestigation(r: Runner, type: string, rec: any, label: string, c: Composed) {
  const res = await r.call('propose_task', {
    title: `Investigate ${label}`.slice(0, 200), type: 'investigation', priority: ['critical', 'p1'].includes(rec.severity) ? 'critical' : 'high', due_date: addDays(3),
    description: `Investigation of ${label}. Answer the questions recorded in the assistant conversation, attach evidence, and escalate to the incident process if malicious activity is confirmed.`,
    links: [{ resource: type, id: rec.id }], reason: 'Investigation requested in the assistant conversation.',
  });
  if (res) c.text += '\n\nI also prepared an **investigation task proposal** — review it below.';
}

async function assignOwner(r: Runner, prompt: string, ctx: TurnContext): Promise<Composed> {
  const c = empty();
  const env = r.env;
  const who = /\b(?:to|owner(?: is| as| =)?|assign)\s+([A-Z][\w.'-]+(?:\s+[A-Z][\w.'-]+)?|[\w.+-]+@[\w.-]+)/.exec(prompt)?.[1];
  if (ctx.record?.id && who && !/^(the|this|that|an?|me)$/i.test(who)) {
    const res = await r.call('propose_owner_assignment', { resource: ctx.record.type, id: ctx.record.id, owner: who });
    c.text = res ? `I prepared a proposal to make **${who}** the owner of ${ctx.record.label}. Review and confirm it below — nothing has changed yet.` : `I couldn’t prepare that assignment — see the limitations below.`;
    c.confidence = res ? 'high' : 'low';
    return c;
  }
  const res = await r.call('search_records', { resource: 'assets', filters: { owner_id: { isnull: true }, criticality: ['critical', 'high'] }, sort: '-criticality', limit: 10 });
  const rows: any[] = (res?.data as any)?.rows ?? [];
  for (const a of rows) c.facts.push({ text: `${a.ref} ${a.name} (${a.criticality}, ${n(a.site_name)}) has no owner.`, citations: cite(env, 'assets', a.id) });
  c.factsTitle = 'Critical/high assets without an owner';
  c.text = ctx.record?.id
    ? `Who should own ${ctx.record.label}? Tell me a name or email, e.g. “assign to jane.doe@example.com”, and I’ll prepare the change for your confirmation.`
    : `${rows.length ? `I found **${(res?.data as any)?.total ?? rows.length} critical/high assets without an owner**. ` : 'All critical/high assets in your scope have an owner. '}Open a record and say “assign to <name or email>” to prepare an assignment.`;
  c.confidence = 'medium';
  return c;
}

async function recordSummary(r: Runner, ctx: TurnContext): Promise<Composed> {
  const c = empty();
  const res = await r.call('get_record', { resource: ctx.record!.type, id: ctx.record!.id });
  if (!res) { c.text = `I couldn’t read ${ctx.record!.label}.`; c.confidence = 'low'; return c; }
  const rec: any = (res.data as any).record;
  const rel: any = (res.data as any).related ?? {};
  const label = res.citations?.[0]?.label ?? ctx.record!.label;
  c.factsTitle = label;
  const fields = ['status', 'severity', 'criticality', 'priority', 'rating', 'site_name', 'zone_name', 'owner_name', 'due_date', 'vendor', 'model', 'firmware', 'patch_status', 'backup_status', 'monitoring_coverage', 'lifecycle_status', 'drift_status', 'last_seen'];
  const parts = fields.filter((f) => rec[f] !== undefined && rec[f] !== null && rec[f] !== '').map((f) => `${h(f.replace('_name', ''))}: ${/_at$|_date$|last_seen/.test(f) ? d(rec[f]) : h(rec[f])}`);
  c.facts.push({ text: parts.join('; ') || 'No summary fields available.', citations: res.citations });
  for (const [k, v] of Object.entries<any>(rel)) if (Array.isArray(v) && v.length) c.facts.push({ text: `${v.length}${(rel[`${k}_truncated`] ? '+' : '')} related ${h(k)}${v[0]?.ref ? ` (e.g. ${v.slice(0, 3).map((x: any) => x.ref).join(', ')})` : ''}.`, citations: [] });
  const unknowns = fields.filter((f) => rec[f] === 'unknown');
  if (unknowns.length) c.limitations.push(`Unknown values: ${unknowns.map(h).join(', ')}.`);
  if (rec.owner_id === null && 'owner_id' in rec) c.limitations.push('This record has no owner.');
  c.text = `Here is a summary of **${label}** from its current record and related data.`;
  c.suggestions = [
    { text: 'Suggest investigation questions', prompt: `What investigation questions should we ask about ${rec.ref ?? label}?` },
    { text: 'Draft a remediation task', prompt: `Draft a remediation task for ${rec.ref ?? label}` },
  ];
  c.confidence = 'high';
  return c;
}

function help(ctx: TurnContext): Composed {
  const c = empty();
  c.text = 'I can answer questions using the records you are allowed to see, and prepare — never execute on my own — tasks, draft change requests, owner assignments and report drafts.';
  c.suggestions = suggestedPrompts(ctx).map((p) => ({ text: p, prompt: p }));
  c.confidence = 'high';
  return c;
}

/** Page/record-aware starter prompts (also used by the UI via /ai/status). */
export function suggestedPrompts(ctx: TurnContext): string[] {
  const t = ctx.record?.type;
  const l = ctx.record?.label ?? 'this record';
  if (t === 'vulnerabilities') return [`Explain ${l} using the linked evidence`, `Draft a remediation task for ${l}`, `Prepare a patch change request for ${l}`, `What investigation questions should we ask?`];
  if (t === 'assets') return [`Summarise ${l}`, 'Draft remediation tasks for this asset', 'Prepare a patch change request for this asset', 'What investigation questions should we ask?'];
  if (t === 'incidents') return [`Summarise the incident timeline`, 'What investigation questions should we ask?', 'Draft an investigation task', 'Draft an alerts and incidents report'];
  if (t === 'alerts') return ['What investigation questions should we ask?', 'Draft an investigation task', `Summarise ${l}`];
  if (t === 'vendor_advisories') return ['Which assets are affected by this advisory?', 'Prepare a patch change request for this advisory', 'Draft remediation tasks for the affected assets'];
  if (t === 'config_items') return ['Explain the configuration drift', 'Draft an investigation task for this drift', 'Prepare a change request to restore the baseline'];
  if (t === 'patches') return ['Prepare a patch change request', `Summarise ${l}`];
  if (t === 'sites') return [`Summarise OT exposure for ${l}`, 'Find overdue actions', 'Compare risk trends over 90 days'];
  const path = ctx.path ?? '/';
  if (path.startsWith('/vulnerabilities')) return ['Draft remediation tasks for the top critical vulnerabilities', 'Find overdue vulnerabilities', 'Draft a vulnerability exposure report for critical and high'];
  if (path.startsWith('/patches')) return ['Which assets are affected by the latest advisory?', 'Prepare a patch change request', 'Draft a patch readiness report'];
  if (path.startsWith('/threats') || path.startsWith('/incidents')) return ['Summarise the latest open incident timeline', 'What investigation questions should we ask?', 'Draft an alerts and incidents report for the last 30 days'];
  if (path.startsWith('/configuration')) return ['Explain configuration drift', 'Draft a configuration drift report'];
  if (path.startsWith('/tasks')) return ['Find overdue actions', 'Which overdue items have no owner?', 'Draft a remediation progress report'];
  if (path.startsWith('/risks')) return ['Compare risk trends over the last 90 days', 'Draft a risk register report'];
  return ['Summarise OT exposure for my site', 'Find overdue actions', 'Compare risk trends over the last 90 days', 'Which assets are affected by the latest advisory?'];
}
