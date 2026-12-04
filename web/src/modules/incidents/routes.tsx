import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const IncidentsList = lazy(() => import('./incidents-list'));
const IncidentDetail = lazy(() => import('./incident-detail'));
const Workspace = lazy(() => import('./workspace'));
const PlaybooksList = lazy(() => import('./playbooks').then((m) => ({ default: m.PlaybooksListPage })));
const PlaybookDetail = lazy(() => import('./playbooks').then((m) => ({ default: m.PlaybookDetailPage })));
const PlaybookNew = lazy(() => import('./playbooks').then((m) => ({ default: m.PlaybookNewPage })));
const PlaybookEdit = lazy(() => import('./playbooks').then((m) => ({ default: m.PlaybookEditPage })));
const Approvals = lazy(() => import('./response-approvals'));
const Recovery = lazy(() => import('./recovery'));
const IncidentNew = lazy(() => import('./incident-form-pages').then((m) => ({ default: m.IncidentNewPage })));
const IncidentEdit = lazy(() => import('./incident-form-pages').then((m) => ({ default: m.IncidentEditPage })));
const ActionNew = lazy(() => import('./incident-form-pages').then((m) => ({ default: m.ActionNewPage })));
const ActionEdit = lazy(() => import('./incident-form-pages').then((m) => ({ default: m.ActionEditPage })));
const TaskNew = lazy(() => import('./incident-form-pages').then((m) => ({ default: m.IncidentTaskNewPage })));
const Contacts = lazy(() => import('./incident-form-pages').then((m) => ({ default: m.IncidentContactsPage })));

const g = (el: React.ReactNode) => <Guard perm="incidents:read">{el}</Guard>;
const w = (el: React.ReactNode) => <Guard perm="incidents:write">{el}</Guard>;

export const order = 45;
export const routes: RouteObject[] = [
  { path: '/incidents', element: g(<IncidentsList />) },
  { path: '/incidents/new', element: w(<IncidentNew />) },
  { path: '/incidents/workspace', element: g(<Workspace />) },
  { path: '/incidents/workspace/:id', element: g(<Workspace />) },
  { path: '/incidents/playbooks', element: g(<PlaybooksList />) },
  { path: '/incidents/playbooks/new', element: w(<PlaybookNew />) },
  { path: '/incidents/playbooks/:id/edit', element: w(<PlaybookEdit />) },
  { path: '/incidents/playbooks/:id', element: g(<PlaybookDetail />) },
  { path: '/incidents/approvals', element: g(<Approvals />) },
  { path: '/incidents/actions/:id/edit', element: w(<ActionEdit />) },
  { path: '/incidents/recovery', element: g(<Recovery />) },
  { path: '/incidents/:id/edit', element: w(<IncidentEdit />) },
  { path: '/incidents/:id/actions/new', element: w(<ActionNew />) },
  { path: '/incidents/:id/tasks/new', element: <Guard perm="incidents:write"><Guard perm="tasks:write"><TaskNew /></Guard></Guard> },
  { path: '/incidents/:id/contacts', element: w(<Contacts />) },
  { path: '/incidents/:id', element: g(<IncidentDetail />) },
];
