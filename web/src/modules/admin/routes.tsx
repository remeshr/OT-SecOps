import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const Overview = lazy(() => import('./admin-overview'));
const Organisation = lazy(() => import('./organisation'));
const Sites = lazy(() => import('./sites'));
const SiteForm = lazy(() => import('./site-form'));
const Users = lazy(() => import('./users'));
const UserInvite = lazy(() => import('./user-invite'));
const UserDetail = lazy(() => import('./user-detail'));
const RoleEditor = lazy(() => import('./role-editor'));
const Auth = lazy(() => import('./auth-settings'));
const Ai = lazy(() => import('./ai-settings'));
const Smtp = lazy(() => import('./smtp-settings'));
const EmailTemplate = lazy(() => import('./email-template-editor'));
const Notifications = lazy(() => import('./notifications-settings'));
const Discovery = lazy(() => import('./discovery-settings'));
const Workflows = lazy(() => import('./workflows'));
const WorkflowEditor = lazy(() => import('./workflows').then((m) => ({ default: m.WorkflowEditorPage })));
const Risk = lazy(() => import('./risk-settings'));
const CustomFields = lazy(() => import('./custom-fields'));
const Branding = lazy(() => import('./branding'));
const ApiKeys = lazy(() => import('./api-keys'));
const ApiKeyNew = lazy(() => import('./api-key-new'));
const Retention = lazy(() => import('./retention'));
const AuditLogs = lazy(() => import('./audit-logs'));
const Health = lazy(() => import('./health'));
const CollectorClient = lazy(() => import('./collector-client'));
const Licensing = lazy(() => import('./licensing'));

const admin = (el: React.ReactNode) => <Guard perm="admin:read">{el}</Guard>;
const adminWrite = (el: React.ReactNode) => <Guard perm="admin:write">{el}</Guard>;
const adminAdmin = (el: React.ReactNode) => <Guard perm="admin:admin">{el}</Guard>;

export const order = 80;
export const routes: RouteObject[] = [
  { path: '/admin', element: admin(<Overview />) },
  { path: '/admin/organisation', element: admin(<Organisation />) },
  { path: '/admin/sites', element: admin(<Sites />) },
  { path: '/admin/sites/new', element: adminWrite(<SiteForm />) },
  { path: '/admin/sites/:id/edit', element: adminWrite(<SiteForm />) },
  { path: '/admin/users', element: admin(<Users />) },
  { path: '/admin/users/invite', element: adminAdmin(<UserInvite />) },
  { path: '/admin/users/:id', element: admin(<UserDetail />) },
  { path: '/admin/roles/new', element: adminAdmin(<RoleEditor />) },
  { path: '/admin/roles/:id', element: admin(<RoleEditor />) },
  { path: '/admin/roles/:id/edit', element: admin(<RoleEditor />) },
  { path: '/admin/auth', element: admin(<Auth />) },
  { path: '/admin/ai', element: admin(<Ai />) },
  { path: '/admin/smtp', element: admin(<Smtp />) },
  { path: '/admin/smtp/templates/:key', element: admin(<EmailTemplate />) },
  { path: '/admin/notifications', element: admin(<Notifications />) },
  { path: '/admin/discovery', element: admin(<Discovery />) },
  { path: '/admin/workflows', element: admin(<Workflows />) },
  { path: '/admin/workflows/:subjectType', element: admin(<WorkflowEditor />) },
  { path: '/admin/risk', element: admin(<Risk />) },
  { path: '/admin/custom-fields', element: admin(<CustomFields />) },
  { path: '/admin/branding', element: admin(<Branding />) },
  { path: '/admin/api-keys', element: admin(<ApiKeys />) },
  { path: '/admin/api-keys/new', element: adminAdmin(<ApiKeyNew />) },
  { path: '/admin/retention', element: admin(<Retention />) },
  { path: '/admin/audit-logs', element: <Guard perm="audit:read"><AuditLogs /></Guard> },
  { path: '/admin/health', element: admin(<Health />) },
  { path: '/admin/collector-client', element: admin(<CollectorClient />) },
  { path: '/admin/licensing', element: admin(<Licensing />) },
];
