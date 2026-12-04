import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const Policies = lazy(() => import('./policies-page'));
const Status = lazy(() => import('./status-page'));
const Detail = lazy(() => import('./backup-detail'));
const Devices = lazy(() => import('./devices-page'));
const RestoreTests = lazy(() => import('./restore-tests-page'));
const Plans = lazy(() => import('./recovery-plans').then((m) => ({ default: m.RecoveryPlansPage })));
const BackupForm = lazy(() => import('./shared').then((m) => ({ default: m.BackupFormPage })));
const PolicyForm = lazy(() => import('./policies-page').then((m) => ({ default: m.BackupPolicyFormPage })));
const ScheduleTest = lazy(() => import('./restore-tests-page').then((m) => ({ default: m.RestoreTestSchedulePage })));
const PlanForm = lazy(() => import('./recovery-plans').then((m) => ({ default: m.RecoveryPlanFormPage })));
const PlanDetail = lazy(() => import('./recovery-plans').then((m) => ({ default: m.RecoveryPlanDetailPage })));

const w = (el: React.ReactNode) => <Guard perm="backups:read"><Guard perm="backups:write">{el}</Guard></Guard>;

export const order = 65;
export const routes: RouteObject[] = [
  { path: '/backups', element: <Guard perm="backups:read"><Status /></Guard> },
  { path: '/backups/policies', element: <Guard perm="backups:read"><Policies /></Guard> },
  { path: '/backups/policies/new', element: w(<PolicyForm />) },
  { path: '/backups/policies/:id/edit', element: w(<PolicyForm />) },
  { path: '/backups/status', element: <Guard perm="backups:read"><Status /></Guard> },
  { path: '/backups/status/new', element: w(<BackupForm />) },
  { path: '/backups/status/:id/edit', element: w(<BackupForm />) },
  { path: '/backups/status/:id', element: <Guard perm="backups:read"><Detail /></Guard> },
  { path: '/backups/devices', element: <Guard perm="backups:read"><Devices /></Guard> },
  { path: '/backups/restore-tests', element: <Guard perm="backups:read"><RestoreTests /></Guard> },
  { path: '/backups/restore-tests/new', element: w(<ScheduleTest />) },
  { path: '/backups/recovery-plans', element: <Guard perm="backups:read"><Plans /></Guard> },
  { path: '/backups/recovery-plans/new', element: w(<PlanForm />) },
  { path: '/backups/recovery-plans/:id/edit', element: w(<PlanForm />) },
  { path: '/backups/recovery-plans/:id', element: <Guard perm="backups:read"><PlanDetail /></Guard> },
];
