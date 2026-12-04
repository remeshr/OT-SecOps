import type { DocColumn } from '../../exports/doc.js';
import { countBy, F, fetchRows, freshnessNotes, kpi, n, pct, plural, SEV_ORDER, SEV4_OPTS, opts } from './helpers.js';
import type { ReportDefinition } from './types.js';

const c = (key: string, label: string, type?: DocColumn['type'], width?: number): DocColumn => ({ key, label, type, width });

// ------------------------------------------------------------------ Risk register & treatment
const RISK_COLS: DocColumn[] = [
  c('ref', 'Risk', 'text', 55), c('title', 'Title'), c('category', 'Category'), c('site_name', 'Site'), c('likelihood', 'L', 'number', 22), c('impact', 'I', 'number', 22),
  c('inherent_score', 'Inherent', 'number', 42), c('residual_likelihood', 'Residual L', 'number', 42), c('residual_impact', 'Residual I', 'number', 42),
  c('residual_score', 'Residual', 'number', 42), c('rating', 'Rating', 'enum', 52), c('treatment', 'Treatment', 'enum'), c('status', 'Status', 'enum'),
  c('owner_name', 'Owner'), c('review_date', 'Review date', 'date'), c('review_overdue', 'Review overdue', 'bool', 45), c('safety_review_status', 'Safety review', 'enum'),
  c('acceptance_expiry', 'Acceptance expiry', 'date'),
];
const LIKELIHOOD = ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'];
const IMPACT = ['Negligible', 'Minor', 'Moderate', 'Major', 'Severe'];

const riskRegister: ReportDefinition = {
  key: 'risk_register', name: 'Risk register and treatment', module: 'risks', category: 'risks',
  description: 'OT risk register with inherent and residual ratings, treatment decisions, review status and a likelihood × impact matrix.',
  audience: 'Risk owners, CISO, risk committee',
  filters: [F.site, { key: 'severity', label: 'Rating', options: SEV4_OPTS }, F.owner, F.status(['identified', 'open', 'treatment_in_progress', 'accepted', 'closed'])],
  extraTables: [{ key: 'matrix', title: 'Likelihood × impact matrix (current rating)' }],
  mainTable: { key: 'risks', title: 'Risk register', columns: RISK_COLS, defaultColumns: ['ref', 'title', 'category', 'inherent_score', 'residual_score', 'rating', 'treatment', 'status', 'owner_name', 'review_date'] },
  build: async (ctx) => {
    const f = ctx.filters;
    const { rows } = await fetchRows<any>(ctx, 'risks', { rating: f.severity, owner_id: f.owner, status: f.status?.length ? f.status : { nin: ['closed'] } }, { sort: '-inherent_score' });
    const hi = rows.filter((r) => ['critical', 'high'].includes(r.rating) && !['closed', 'accepted'].includes(r.status));
    const undecided = rows.filter((r) => r.treatment === 'undecided' || !r.treatment);
    const overdue = rows.filter((r) => r.review_overdue);
    const accepted = rows.filter((r) => r.status === 'accepted');
    const safety = rows.filter((r) => r.safety_review_status === 'pending');
    const reduced = rows.filter((r) => r.residual_score != null && r.inherent_score != null && r.residual_score < r.inherent_score);
    const matrix = [5, 4, 3, 2, 1].map((l) => {
      const row: Record<string, any> = { likelihood: `${l} · ${LIKELIHOOD[l - 1]}` };
      for (let i = 1; i <= 5; i++) row[`i${i}`] = rows.filter((r) => (r.residual_likelihood ?? r.likelihood) === l && (r.residual_impact ?? r.impact) === i).length;
      return row;
    });
    const summary = [
      `${plural(rows.length, 'risk')} in scope; ${n(hi.length)} open risks rated critical or high.`,
      `${n(reduced.length)} risks have an assessed residual score lower than their inherent score; ${n(rows.filter((r) => r.residual_score == null).length)} have no residual assessment yet.`,
      undecided.length ? `${plural(undecided.length, 'risk')} have no treatment decision.` : 'Every risk in scope has a treatment decision.',
      `${plural(overdue.length, 'risk')} overdue for review; ${plural(accepted.length, 'risk')} formally accepted; ${plural(safety.length, 'risk')} awaiting qualified safety review.`,
    ];
    const recs: string[] = [];
    if (undecided.filter((r) => ['critical', 'high'].includes(r.rating)).length) recs.push('Agree treatment decisions for critical/high risks that are still undecided.');
    if (overdue.length) recs.push(`Complete overdue reviews for ${plural(overdue.length, 'risk')}.`);
    if (safety.length) recs.push(`Arrange qualified safety review for ${plural(safety.length, 'risk')} with safety impact.`);
    return {
      executiveSummary: summary,
      kpis: [
        kpi('Risks in scope', rows.length), kpi('Critical / high (open)', hi.length, undefined, hi.length ? 'warn' : 'good'), kpi('No treatment decision', undecided.length, undefined, undecided.length ? 'warn' : 'good'),
        kpi('Review overdue', overdue.length, undefined, overdue.length ? 'warn' : 'good'), kpi('Accepted', accepted.length), kpi('Safety review pending', safety.length, undefined, safety.length ? 'warn' : 'good'),
      ],
      charts: [
        { title: 'Risks by current rating', type: 'donut', data: countBy(rows, (r) => r.rating, SEV_ORDER) },
        { title: 'Risks by category', type: 'hbar', data: countBy(rows, (r) => r.category).slice(0, 10) },
        { title: 'Treatment decisions', type: 'donut', data: countBy(rows, (r) => r.treatment) },
        { title: 'Risks by status', type: 'bar', data: countBy(rows, (r) => r.status, ['identified', 'open', 'treatment_in_progress', 'accepted', 'closed']) },
      ],
      tables: [
        { key: 'risks', title: 'Risk register', columns: RISK_COLS, rows },
        { key: 'matrix', title: 'Likelihood × impact matrix (current rating)', columns: [c('likelihood', 'Likelihood \\ Impact'), ...IMPACT.map((x, i) => c(`i${i + 1}`, `${i + 1} · ${x}`, 'number'))], rows: matrix, note: 'Counts use residual likelihood and impact where assessed, otherwise inherent.' },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), 'Closed risks are excluded unless the Status filter includes “Closed”. Ratings use the organisation’s configured thresholds.'],
      landscape: true,
    };
  },
};

// ------------------------------------------------------------------ Compliance evidence & audit findings
const CTL_COLS: DocColumn[] = [
  c('framework_name', 'Framework'), c('control_id', 'Control', 'text', 55), c('title', 'Title'), c('domain', 'Domain'), c('applicability', 'Applicability', 'enum'),
  c('implementation_status', 'Implementation', 'enum'), c('assessment_status', 'Assessment', 'enum'), c('last_assessed', 'Last assessed', 'date'),
  c('next_review', 'Next review', 'date'), c('evidence_count', 'Current evidence', 'number', 50), c('owner_name', 'Owner'),
];

const compliance: ReportDefinition = {
  key: 'compliance_evidence', name: 'Compliance evidence and audit findings', module: 'compliance', category: 'compliance',
  description: 'Control assessment coverage per framework, evidence currency and open audit findings. Not a certification.',
  audience: 'Compliance managers, auditors',
  filters: [F.site, F.owner, { key: 'status', label: 'Assessment status', options: opts(['not_assessed', 'effective', 'partially_effective', 'ineffective']) }, { key: 'severity', label: 'Finding severity', options: opts(['critical', 'high', 'medium', 'low', 'observation']) }],
  extraTables: [{ key: 'frameworks', title: 'Framework coverage' }, { key: 'findings', title: 'Open audit findings' }],
  mainTable: { key: 'controls', title: 'Controls', columns: CTL_COLS, defaultColumns: ['framework_name', 'control_id', 'title', 'applicability', 'implementation_status', 'assessment_status', 'last_assessed', 'evidence_count', 'owner_name'] },
  build: async (ctx) => {
    const f = ctx.filters;
    const { rows } = await fetchRows<any>(ctx, 'controls', { owner_id: f.owner, assessment_status: f.status }, { sort: 'control_id' });
    const frameworks = (await fetchRows<any>(ctx, 'frameworks', { status: ['active'] }, { sort: 'name' })).rows;
    const evidence = (await fetchRows<any>(ctx, 'evidence', {})).rows;
    const findings = (await fetchRows<any>(ctx, 'audit_findings', { severity: f.severity, status: { nin: ['closed'] } }, { sort: 'due_date' })).rows;
    const applicable = rows.filter((r) => r.applicability === 'applicable');
    const assessed = applicable.filter((r) => r.assessment_status && r.assessment_status !== 'not_assessed');
    const effective = applicable.filter((r) => ['effective', 'partially_effective'].includes(r.assessment_status));
    const tbd = rows.filter((r) => r.applicability === 'to_be_determined');
    const noEvidence = applicable.filter((r) => !r.evidence_count);
    const ev = (s: string) => evidence.filter((e) => e.status === s).length;
    const overdueF = findings.filter((x) => x.overdue);
    const fwRows = frameworks.map((fw) => ({ ...fw, assessed_pct: fw.applicable_count ? `${Math.round((fw.assessed_count / fw.applicable_count) * 100)}%` : 'No applicable controls', unassessed: Math.max(0, (fw.applicable_count ?? 0) - (fw.assessed_count ?? 0)) }));
    const summary = [
      'This report summarises recorded self-assessment status and evidence; it is not a certification or an audit opinion.',
      ...(applicable.length ? [
        `${plural(frameworks.length, 'active framework')}; ${n(applicable.length)} applicable controls, of which ${n(assessed.length)} have been assessed (${pct(assessed.length, applicable.length)}%) and ${n(applicable.length - assessed.length)} remain unassessed.`,
        `${n(effective.length)} applicable controls are assessed effective or partially effective (${pct(effective.length, applicable.length)}% of applicable). Unassessed controls are not counted as covered.`,
      ] : [`${plural(frameworks.length, 'active framework')}; no applicable controls are recorded in scope, so assessment coverage cannot be stated.`]),
      `${plural(tbd.length, 'control')} still have applicability to be determined; ${plural(noEvidence.length, 'applicable control')} have no current evidence linked.`,
      `Evidence: ${n(ev('current'))} current, ${n(ev('expiring'))} expiring within 30 days, ${n(ev('expired'))} expired, ${n(ev('requested'))} requested and outstanding.`,
      `${plural(findings.length, 'open audit finding')}; ${n(overdueF.length)} past their due date.`,
    ];
    const recs: string[] = [];
    if (applicable.length - assessed.length) recs.push(`Schedule assessments for the ${plural(applicable.length - assessed.length, 'unassessed applicable control')}.`);
    if (ev('expired') + ev('expiring')) recs.push(`Refresh ${plural(ev('expired') + ev('expiring'), 'evidence item')} that are expired or expiring.`);
    if (overdueF.length) recs.push(`Agree revised dates or escalate the ${plural(overdueF.length, 'overdue audit finding')}.`);
    if (tbd.length) recs.push(`Decide applicability (with rationale) for ${plural(tbd.length, 'control')}.`);
    return {
      executiveSummary: summary,
      kpis: [
        kpi('Applicable controls', applicable.length), kpi('Assessed', assessed.length, applicable.length ? `${pct(assessed.length, applicable.length)}% of applicable` : 'No applicable controls'),
        kpi('Unassessed', applicable.length - assessed.length, 'Not counted as covered', applicable.length - assessed.length ? 'warn' : 'good'),
        kpi('Effective / partial', effective.length, applicable.length ? `${pct(effective.length, applicable.length)}% of applicable` : undefined),
        kpi('Evidence expired', ev('expired'), undefined, ev('expired') ? 'bad' : 'good'), kpi('Open findings', findings.length, `${n(overdueF.length)} overdue`, overdueF.length ? 'bad' : 'neutral'),
      ],
      charts: [
        { title: 'Assessed share of applicable controls per framework (%)', type: 'hbar', data: frameworks.filter((fw) => fw.applicable_count).map((fw) => ({ label: fw.name, value: Math.round((fw.assessed_count / fw.applicable_count) * 100) })) },
        { title: 'Assessment status (applicable controls)', type: 'donut', data: countBy(applicable, (r) => r.assessment_status) },
        { title: 'Evidence status', type: 'donut', data: countBy(evidence, (e) => e.status) },
        { title: 'Open findings by severity', type: 'donut', data: countBy(findings, (x) => x.severity, SEV_ORDER) },
      ],
      tables: [
        { key: 'controls', title: 'Controls', columns: CTL_COLS, rows },
        { key: 'frameworks', title: 'Framework coverage', columns: [c('name', 'Framework'), c('version', 'Version'), c('control_count', 'Controls', 'number'), c('applicable_count', 'Applicable', 'number'), c('assessed_count', 'Assessed', 'number'), c('unassessed', 'Unassessed', 'number'), c('implemented_count', 'Implemented', 'number'), c('assessed_pct', 'Assessed share'), c('content_source', 'Content source', 'enum')], rows: fwRows },
        { key: 'findings', title: 'Open audit findings', columns: [c('ref', 'Finding', 'text', 55), c('title', 'Title'), c('severity', 'Severity', 'enum', 55), c('audit_name', 'Audit'), c('control_code', 'Control'), c('site_name', 'Site'), c('owner_name', 'Owner'), c('due_date', 'Due', 'date'), c('overdue', 'Overdue', 'bool', 42), c('status', 'Status', 'enum')], rows: findings },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), 'Frameworks and controls are organisation-wide; the site filter applies to audit findings only.', 'Framework content marked “summary only” reflects licensing limits on reproducing standard text.'],
      landscape: true,
    };
  },
};

export const GOVERNANCE_REPORTS = [riskRegister, compliance];
