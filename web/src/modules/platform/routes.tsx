import { lazy } from 'react';
import { Navigate, type RouteObject } from 'react-router-dom';

const Notifications = lazy(() => import('./notifications'));
const Jobs = lazy(() => import('./jobs'));
const SavedViews = lazy(() => import('./saved-views'));
const Inbox = lazy(() => import('./inbox'));

/** Personal platform pages (every signed-in member). /imports belongs to the assets module. */
export const order = 86;
export const routes: RouteObject[] = [
  { path: '/notifications', element: <Notifications /> },
  { path: '/jobs', element: <Jobs /> },
  { path: '/exports', element: <Navigate to="/reports/exports" replace /> },
  { path: '/saved-views', element: <SavedViews /> },
  { path: '/inbox', element: <Inbox /> },
];
