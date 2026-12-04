import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';
import { FlagRedirect } from './flag-redirect';

const VulnsList = lazy(() => import('./vulns-list'));
const VulnDetail = lazy(() => import('./vuln-detail'));
const VulnImport = lazy(() => import('./import-page'));
const VulnCreate = lazy(() => import('./vuln-forms').then((m) => ({ default: m.VulnCreatePage })));
const Triage = lazy(() => import('./vuln-forms').then((m) => ({ default: m.TriagePage })));
const RemediationTaskNew = lazy(() => import('./vuln-forms').then((m) => ({ default: m.RemediationTaskNewPage })));
const ExceptionNew = lazy(() => import('./vuln-forms').then((m) => ({ default: m.ExceptionNewPage })));
const AssessmentNew = lazy(() => import('./vuln-forms').then((m) => ({ default: m.AssessmentNewPage })));
const PolicyForm = lazy(() => import('./vuln-forms').then((m) => ({ default: m.PolicyFormPage })));
const Assessments = lazy(() => import('./assessments').then((m) => ({ default: m.AssessmentsListPage })));
const AssessmentDetail = lazy(() => import('./assessments').then((m) => ({ default: m.AssessmentDetailPage })));
const Policies = lazy(() => import('./policies'));
const AffectedAssets = lazy(() => import('./affected-assets'));
const Prioritisation = lazy(() => import('./prioritisation'));
const Remediation = lazy(() => import('./remediation'));
const Exceptions = lazy(() => import('./exceptions'));

const g = (el: React.ReactNode, perm = 'vulns:read') => <Guard perm={perm}>{el}</Guard>;

export const order = 30;
export const routes: RouteObject[] = [
  { path: '/vulnerabilities', element: g(<FlagRedirect flags={{ create: '/vulnerabilities/new', import: '/vulnerabilities/import' }}><VulnsList /></FlagRedirect>) },
  { path: '/vulnerabilities/new', element: g(<VulnCreate />, 'vulns:write') },
  { path: '/vulnerabilities/import', element: g(<VulnImport />, 'vulns:write') },
  { path: '/vulnerabilities/assessments', element: g(<FlagRedirect flags={{ create: '/vulnerabilities/assessments/new' }}><Assessments /></FlagRedirect>) },
  { path: '/vulnerabilities/assessments/new', element: g(<AssessmentNew />, 'vulns:write') },
  { path: '/vulnerabilities/assessments/:id', element: g(<AssessmentDetail />) },
  { path: '/vulnerabilities/policies', element: g(<FlagRedirect flags={{ create: '/vulnerabilities/policies/new' }}><Policies /></FlagRedirect>) },
  { path: '/vulnerabilities/policies/new', element: g(<PolicyForm />, 'vulns:approve') },
  { path: '/vulnerabilities/policies/:id/edit', element: g(<PolicyForm />, 'vulns:approve') },
  { path: '/vulnerabilities/affected-assets', element: g(<AffectedAssets />) },
  { path: '/vulnerabilities/prioritisation', element: g(<Prioritisation />) },
  { path: '/vulnerabilities/remediation', element: g(<Remediation />) },
  { path: '/vulnerabilities/exceptions', element: g(<FlagRedirect flags={{ create: '/vulnerabilities/exceptions/new' }}><Exceptions /></FlagRedirect>) },
  { path: '/vulnerabilities/exceptions/new', element: g(<ExceptionNew />, 'vulns:write') },
  { path: '/vulnerabilities/:id/triage', element: g(<Triage />, 'vulns:write') },
  { path: '/vulnerabilities/:id/remediation/new', element: g(<RemediationTaskNew />, 'vulns:write') },
  { path: '/vulnerabilities/:id', element: g(<VulnDetail />) },
];
