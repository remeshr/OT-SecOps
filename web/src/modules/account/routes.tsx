import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const Profile = lazy(() => import('./profile'));
const Security = lazy(() => import('./security'));
const SecurityMfa = lazy(() => import('./security-mfa'));
const Preferences = lazy(() => import('./preferences'));
const NotificationPrefs = lazy(() => import('./notification-prefs'));
const Tasks = lazy(() => import('./tasks'));
const Help = lazy(() => import('./help'));

/** Personal pages: available to every signed-in member (no module permission required). */
export const order = 85;
export const routes: RouteObject[] = [
  { path: '/account/profile', element: <Profile /> },
  { path: '/account/security', element: <Security /> },
  { path: '/account/security/mfa', element: <SecurityMfa /> },
  { path: '/account/preferences', element: <Preferences /> },
  { path: '/account/notifications', element: <NotificationPrefs /> },
  { path: '/account/tasks', element: <Tasks /> },
  { path: '/help', element: <Help /> },
];
