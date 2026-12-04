import { lazy, type ReactNode } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';
import { CreateRedirect } from './create-redirect';

const Inventory = lazy(() => import('./inventory').then((m) => ({ default: m.PatchInventoryPage })));
const Available = lazy(() => import('./inventory').then((m) => ({ default: m.AvailableUpdatesPage })));
const PatchDetail = lazy(() => import('./patch-detail'));
const Advisories = lazy(() => import('./advisories').then((m) => ({ default: m.AdvisoriesPage })));
const AdvisoryDetail = lazy(() => import('./advisories').then((m) => ({ default: m.AdvisoryDetailPage })));
const Testing = lazy(() => import('./testing'));
const Approvals = lazy(() => import('./approvals'));
const Windows = lazy(() => import('./windows'));
const Deployments = lazy(() => import('./deployments').then((m) => ({ default: m.DeploymentsPage })));
const DeploymentDetail = lazy(() => import('./deployments').then((m) => ({ default: m.DeploymentDetailPage })));
const Wizard = lazy(() => import('./deployment-wizard'));
const Rollback = lazy(() => import('./rollback'));
const PatchForm = lazy(() => import('./forms').then((m) => ({ default: m.PatchFormPage })));
const AdvisoryForm = lazy(() => import('./forms').then((m) => ({ default: m.AdvisoryFormPage })));
const TestForm = lazy(() => import('./forms').then((m) => ({ default: m.TestFormPage })));
const WindowForm = lazy(() => import('./forms').then((m) => ({ default: m.WindowFormPage })));
const RollbackForm = lazy(() => import('./forms').then((m) => ({ default: m.RollbackFormPage })));

const g = (el: ReactNode) => <Guard perm="patches:read">{el}</Guard>;
const v = (el: ReactNode) => <Guard perm="vulns:read">{el}</Guard>;
/** Legacy `?create=1` links redirect to the dedicated create page (other query params are forwarded). */
const c = (to: string, el: ReactNode) => <CreateRedirect to={to}>{el}</CreateRedirect>;

export const order = 31;
export const routes: RouteObject[] = [
  { path: '/patches', element: g(c('/patches/new', <Inventory />)) },
  { path: '/patches/new', element: g(<PatchForm key="new" />) },
  { path: '/patches/available', element: g(<Available />) },
  // Advisories are vulnerability-module records surfaced under Patch management.
  { path: '/patches/advisories', element: v(c('/patches/advisories/new', <Advisories />)) },
  { path: '/patches/advisories/new', element: v(<AdvisoryForm />) },
  { path: '/patches/advisories/:id', element: v(<AdvisoryDetail />) },
  { path: '/patches/testing', element: g(c('/patches/testing/new', <Testing />)) },
  { path: '/patches/testing/new', element: g(<TestForm key="new" />) },
  { path: '/patches/testing/:id/edit', element: g(<TestForm key="edit" />) },
  { path: '/patches/approvals', element: g(<Approvals />) },
  { path: '/patches/windows', element: g(c('/patches/windows/new', <Windows />)) },
  { path: '/patches/windows/new', element: g(<WindowForm key="new" />) },
  { path: '/patches/windows/:id/edit', element: g(<WindowForm key="edit" />) },
  { path: '/patches/deployments', element: g(<Deployments />) },
  { path: '/patches/deployments/new', element: g(<Wizard />) },
  { path: '/patches/deployments/:id', element: g(<DeploymentDetail />) },
  { path: '/patches/rollback', element: g(c('/patches/rollback/new', <Rollback />)) },
  { path: '/patches/rollback/new', element: g(<RollbackForm key="new" />) },
  { path: '/patches/rollback/:id/edit', element: g(<RollbackForm key="edit" />) },
  { path: '/patches/:id/edit', element: g(<PatchForm key="edit" />) },
  { path: '/patches/:id', element: g(<PatchDetail />) },
];
