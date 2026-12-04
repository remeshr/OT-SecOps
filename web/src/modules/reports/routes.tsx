import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const ReportCentre = lazy(() => import('./report-centre'));
const PreviewPage = lazy(() => import('./preview-page'));
const BuilderPage = lazy(() => import('./builder-page'));
const ScheduledPage = lazy(() => import('./scheduled-page'));
const ScheduleFormPage = lazy(() => import('./schedule-form-page'));
const ExportsPage = lazy(() => import('./exports-page'));
const CustomListPage = lazy(() => import('./custom-list-page'));
const CustomBuilderPage = lazy(() => import('./custom-builder-page'));

const guard = (el: React.ReactNode) => <Guard perm="reports:read">{el}</Guard>;

export const order = 80;
export const routes: RouteObject[] = [
  { path: '/reports', element: guard(<ReportCentre />) },
  { path: '/reports/assets', element: guard(<ReportCentre category="assets" key="assets" />) },
  { path: '/reports/vulnerabilities', element: guard(<ReportCentre category="vulnerabilities" key="vulnerabilities" />) },
  { path: '/reports/patches', element: guard(<ReportCentre category="patches" key="patches" />) },
  { path: '/reports/risks', element: guard(<ReportCentre category="risks" key="risks" />) },
  { path: '/reports/compliance', element: guard(<ReportCentre category="compliance" key="compliance" />) },
  { path: '/reports/preview/:type', element: guard(<PreviewPage />) },
  { path: '/reports/builder', element: guard(<BuilderPage />) },
  { path: '/reports/custom', element: guard(<CustomListPage />) },
  { path: '/reports/custom/new', element: guard(<CustomBuilderPage key="new" />) },
  { path: '/reports/custom/:id', element: guard(<CustomBuilderPage />) },
  { path: '/reports/scheduled', element: guard(<ScheduledPage />) },
  { path: '/reports/scheduled/new', element: guard(<ScheduleFormPage key="new" />) },
  { path: '/reports/scheduled/:id/edit', element: guard(<ScheduleFormPage />) },
  { path: '/reports/exports', element: guard(<ExportsPage />) },
];
