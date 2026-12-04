import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';

const SignIn = lazy(() => import('./signin'));
const Mfa = lazy(() => import('./mfa'));
const Forgot = lazy(() => import('./password-pages').then((m) => ({ default: m.ForgotPasswordPage })));
const Reset = lazy(() => import('./password-pages').then((m) => ({ default: m.ResetPasswordPage })));
const AcceptInvite = lazy(() => import('./password-pages').then((m) => ({ default: m.AcceptInvitePage })));
const Setup = lazy(() => import('./setup'));
const Onboarding = lazy(() => import('./onboarding'));

export const order = 1;
export const publicRoutes: RouteObject[] = [
  { path: '/auth/signin', element: <SignIn /> },
  { path: '/auth/mfa', element: <Mfa /> },
  { path: '/auth/forgot-password', element: <Forgot /> },
  { path: '/auth/reset-password', element: <Reset /> },
  { path: '/auth/accept-invite', element: <AcceptInvite /> },
  { path: '/setup', element: <Setup /> },
];
/** Guided onboarding runs inside the authenticated shell. */
export const routes: RouteObject[] = [
  { path: '/setup/onboarding', element: <Onboarding /> },
];
