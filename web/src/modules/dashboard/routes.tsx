import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const DashboardPage = lazy(() => import('./dashboard-page'));

export const order = 0;
export const routes: RouteObject[] = [{ path: '/', element: <Guard perm="dashboard:read"><DashboardPage /></Guard> }];
