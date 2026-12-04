import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const Collectors = lazy(() => import('./collectors'));
const CollectorDetail = lazy(() => import('./collector-detail'));
const CollectorRegister = lazy(() => import('./collector-register'));
const CollectorEdit = lazy(() => import('./collector-edit'));
const IntegrationDetail = lazy(() => import('./integration-detail'));
const ApiWebhooks = lazy(() => import('./api-webhooks'));
const WebhookForm = lazy(() => import('./webhook-form'));
const Siem = lazy(() => import('./category-page').then((m) => ({ default: m.SiemPage })));
const Firewalls = lazy(() => import('./category-page').then((m) => ({ default: m.FirewallsPage })));
const Vendors = lazy(() => import('./category-page').then((m) => ({ default: m.VendorsPage })));
const Backup = lazy(() => import('./category-page').then((m) => ({ default: m.BackupPage })));
const Itsm = lazy(() => import('./category-page').then((m) => ({ default: m.ItsmPage })));

const g = (el: React.ReactNode) => <Guard perm="integrations:read">{el}</Guard>;
const w = (el: React.ReactNode) => <Guard perm="integrations:write">{el}</Guard>;
const a = (el: React.ReactNode) => <Guard perm="integrations:admin">{el}</Guard>;

export const order = 75;
export const routes: RouteObject[] = [
  { path: '/integrations', element: g(<Collectors />) },
  { path: '/integrations/collectors/register', element: w(<CollectorRegister />) },
  { path: '/integrations/collectors/:id', element: g(<CollectorDetail />) },
  { path: '/integrations/collectors/:id/edit', element: w(<CollectorEdit />) },
  { path: '/integrations/siem', element: g(<Siem />) },
  { path: '/integrations/firewalls', element: g(<Firewalls />) },
  { path: '/integrations/vendors', element: g(<Vendors />) },
  { path: '/integrations/backup', element: g(<Backup />) },
  { path: '/integrations/itsm', element: g(<Itsm />) },
  { path: '/integrations/api', element: g(<ApiWebhooks />) },
  { path: '/integrations/api/webhooks/new', element: a(<WebhookForm />) },
  { path: '/integrations/api/webhooks/:id/edit', element: a(<WebhookForm />) },
  { path: '/integrations/:id', element: g(<IntegrationDetail />) },
  { path: '/integrations/:id/setup', element: g(<IntegrationDetail />) },
];
