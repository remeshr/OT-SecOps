import type { RouteObject } from 'react-router-dom';
import { AccessDeniedPage, MaintenancePage, SessionExpiredPage } from './status-pages';

export const order = 99;
export const publicRoutes: RouteObject[] = [
  { path: '/access-denied', element: <AccessDeniedPage /> },
  { path: '/session-expired', element: <SessionExpiredPage /> },
  { path: '/maintenance', element: <MaintenancePage /> },
];
