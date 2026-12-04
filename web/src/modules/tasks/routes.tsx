import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const Tasks = lazy(() => import('./tasks-page'));
const TaskDetail = lazy(() => import('./task-detail'));
const Changes = lazy(() => import('./changes-page'));
const ChangeDetail = lazy(() => import('./change-detail'));
const NewTask = lazy(() => import('./task-form').then((m) => ({ default: m.NewTaskPage })));
const EditTask = lazy(() => import('./task-form').then((m) => ({ default: m.EditTaskPage })));
const NewChange = lazy(() => import('./change-form').then((m) => ({ default: m.NewChangePage })));
const EditChange = lazy(() => import('./change-form').then((m) => ({ default: m.EditChangePage })));
const Approvals = lazy(() => import('./approvals-page'));
const ApprovalDetail = lazy(() => import('./approval-detail'));
const Scheduled = lazy(() => import('./scheduled-page'));

export const order = 75;
export const routes: RouteObject[] = [
  { path: '/tasks', element: <Guard perm="tasks:read"><Tasks /></Guard> },
  { path: '/tasks/new', element: <Guard perm="tasks:write"><NewTask /></Guard> },
  { path: '/tasks/changes', element: <Guard perm="tasks:read"><Changes /></Guard> },
  { path: '/tasks/changes/new', element: <Guard perm="tasks:write"><NewChange /></Guard> },
  { path: '/tasks/changes/:id/edit', element: <Guard perm="tasks:write"><EditChange /></Guard> },
  { path: '/tasks/changes/:id', element: <Guard perm="tasks:read"><ChangeDetail /></Guard> },
  { path: '/tasks/approvals', element: <Guard perm="tasks:read"><Approvals /></Guard> },
  { path: '/tasks/approvals/:id', element: <Guard perm="tasks:read"><ApprovalDetail /></Guard> },
  { path: '/tasks/scheduled', element: <Guard perm="tasks:read"><Scheduled /></Guard> },
  { path: '/tasks/:id/edit', element: <Guard perm="tasks:write"><EditTask /></Guard> },
  { path: '/tasks/:id', element: <Guard perm="tasks:read"><TaskDetail /></Guard> },
];
