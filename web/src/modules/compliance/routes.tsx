import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const Frameworks = lazy(() => import('./frameworks-page'));
const FrameworkDetail = lazy(() => import('./framework-detail'));
const ControlDetail = lazy(() => import('./control-detail'));
const Policies = lazy(() => import('./policies').then((m) => ({ default: m.PoliciesPage })));
const PolicyDetail = lazy(() => import('./policies').then((m) => ({ default: m.PolicyDetailPage })));
const Evidence = lazy(() => import('./evidence-page'));
const Audits = lazy(() => import('./audits').then((m) => ({ default: m.AuditsPage })));
const AuditDetail = lazy(() => import('./audits').then((m) => ({ default: m.AuditDetailPage })));
const Findings = lazy(() => import('./findings-page'));

const FindingDetail = lazy(() => import('./findings-page').then((m) => ({ default: m.FindingDetailPage })));
const fp = (k: string) => lazy(() => import('./form-pages').then((m: any) => ({ default: m[k] })));
const FrameworkForm = fp('FrameworkFormPage');
const ControlForm = fp('ControlFormPage');
const PolicyForm = fp('PolicyFormPage');
const AuditForm = fp('AuditFormPage');
const FindingForm = fp('FindingFormPage');
const EvidenceEdit = fp('EvidenceEditPage');

const g = (el: React.ReactNode) => <Guard perm="compliance:read">{el}</Guard>;

const w = (el: React.ReactNode) => g(<Guard perm="compliance:write">{el}</Guard>);

export const order = 70;
export const routes: RouteObject[] = [
  { path: '/compliance', element: g(<Frameworks />) },
  { path: '/compliance/frameworks', element: g(<Frameworks />) },
  { path: '/compliance/frameworks/new', element: w(<FrameworkForm />) },
  { path: '/compliance/frameworks/:id/edit', element: w(<FrameworkForm />) },
  { path: '/compliance/frameworks/:id', element: g(<FrameworkDetail />) },
  { path: '/compliance/controls/new', element: w(<ControlForm />) },
  { path: '/compliance/controls/:id/edit', element: w(<ControlForm />) },
  { path: '/compliance/controls/:id', element: g(<ControlDetail />) },
  { path: '/compliance/policies', element: g(<Policies />) },
  { path: '/compliance/policies/new', element: w(<PolicyForm />) },
  { path: '/compliance/policies/:id/edit', element: w(<PolicyForm />) },
  { path: '/compliance/policies/:id', element: g(<PolicyDetail />) },
  { path: '/compliance/evidence', element: g(<Evidence />) },
  { path: '/compliance/evidence/:id/edit', element: w(<EvidenceEdit />) },
  { path: '/compliance/audits', element: g(<Audits />) },
  { path: '/compliance/audits/new', element: w(<AuditForm />) },
  { path: '/compliance/audits/:id/edit', element: w(<AuditForm />) },
  { path: '/compliance/audits/:id', element: g(<AuditDetail />) },
  { path: '/compliance/findings', element: g(<Findings />) },
  { path: '/compliance/findings/new', element: w(<FindingForm />) },
  { path: '/compliance/findings/:id/edit', element: w(<FindingForm />) },
  { path: '/compliance/findings/:id', element: g(<FindingDetail />) },
];
