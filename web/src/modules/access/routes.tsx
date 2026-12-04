import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Navigate } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const Accounts = lazy(() => import('./accounts'));
const AccountDetail = lazy(() => import('./account-detail'));
const Roles = lazy(() => import('./roles'));
const Privileged = lazy(() => import('./privileged'));
const Vendors = lazy(() => import('./vendors'));
const Requests = lazy(() => import('./requests'));
const Sessions = lazy(() => import('./sessions'));
const AccountForm = lazy(() => import('./forms').then((m) => ({ default: m.AccountFormPage })));
const RequestForm = lazy(() => import('./forms').then((m) => ({ default: m.RequestFormPage })));
const VendorForm = lazy(() => import('./forms').then((m) => ({ default: m.VendorFormPage })));
const RoleForm = lazy(() => import('./forms').then((m) => ({ default: m.RoleFormPage })));

const g = (el: React.ReactNode) => <Guard perm="access:read">{el}</Guard>;
const w = (el: React.ReactNode) => <Guard perm="access:write">{el}</Guard>;

export const order = 50;
export const routes: RouteObject[] = [
  { path: '/access', element: <Navigate to="/access/accounts" replace /> },
  { path: '/access/accounts', element: g(<Accounts />) },
  { path: '/access/accounts/new', element: w(<AccountForm />) },
  { path: '/access/accounts/:id/edit', element: w(<AccountForm />) },
  { path: '/access/accounts/:id', element: g(<AccountDetail />) },
  { path: '/access/roles', element: g(<Roles />) },
  { path: '/access/roles/new', element: w(<RoleForm />) },
  { path: '/access/roles/:id/edit', element: w(<RoleForm />) },
  { path: '/access/privileged', element: g(<Privileged />) },
  { path: '/access/vendors', element: g(<Vendors />) },
  { path: '/access/vendors/new', element: w(<VendorForm />) },
  { path: '/access/vendors/:id/edit', element: w(<VendorForm />) },
  { path: '/access/requests', element: g(<Requests />) },
  { path: '/access/requests/new', element: w(<RequestForm />) },
  { path: '/access/requests/:id/edit', element: w(<RequestForm />) },
  { path: '/access/sessions', element: g(<Sessions />) },
];
