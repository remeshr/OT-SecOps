import { lazy, type ReactNode } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const Inventory = lazy(() => import('./config-pages').then((m) => ({ default: m.ConfigInventoryPage })));
const Detail = lazy(() => import('./config-pages').then((m) => ({ default: m.ConfigDetailPage })));
const ConfigForm = lazy(() => import('./config-pages').then((m) => ({ default: m.ConfigFormPage })));
const Baselines = lazy(() => import('./baselines').then((m) => ({ default: m.BaselinesPage })));
const BaselineDetail = lazy(() => import('./baselines').then((m) => ({ default: m.BaselineDetailPage })));
const BaselineForm = lazy(() => import('./baselines').then((m) => ({ default: m.BaselineFormPage })));
const BaselineExceptionForm = lazy(() => import('./baselines').then((m) => ({ default: m.BaselineExceptionFormPage })));
const Changes = lazy(() => import('./changes'));
const Backups = lazy(() => import('./backups-compliance').then((m) => ({ default: m.ConfigBackupsPage })));
const Compliance = lazy(() => import('./backups-compliance').then((m) => ({ default: m.ConfigCompliancePage })));

const g = (el: ReactNode) => <Guard perm="config:read">{el}</Guard>;
const w = (el: ReactNode) => <Guard perm="config:write">{el}</Guard>;

export const order = 32;
export const routes: RouteObject[] = [
  { path: '/configuration', element: g(<Inventory />) },
  { path: '/configuration/new', element: w(<ConfigForm />) },
  { path: '/configuration/baselines', element: g(<Baselines />) },
  { path: '/configuration/baselines/new', element: w(<BaselineForm />) },
  { path: '/configuration/baselines/:id', element: g(<BaselineDetail />) },
  { path: '/configuration/baselines/:id/edit', element: w(<BaselineForm />) },
  { path: '/configuration/baselines/:id/exceptions/new', element: w(<BaselineExceptionForm />) },
  { path: '/configuration/changes', element: g(<Changes />) },
  { path: '/configuration/backups', element: g(<Backups />) },
  { path: '/configuration/compliance', element: g(<Compliance />) },
  { path: '/configuration/:id', element: g(<Detail />) },
  { path: '/configuration/:id/edit', element: w(<ConfigForm />) },
];
