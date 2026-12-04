import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const AiWorkspace = lazy(() => import('./ai-workspace'));

export const order = 90;
export const routes: RouteObject[] = [{ path: '/ai', element: <Guard perm="ai:read"><AiWorkspace /></Guard> }];
