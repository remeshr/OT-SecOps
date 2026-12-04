import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const Register = lazy(() => import('./risk-register'));
const Detail = lazy(() => import('./risk-detail'));
const Criticality = lazy(() => import('./criticality-page'));
const Impact = lazy(() => import('./impact-page'));
const Assessments = lazy(() => import('./assessments-page'));
const Mitigation = lazy(() => import('./mitigation-page'));
const Acceptance = lazy(() => import('./acceptance-page'));
const RiskForm = lazy(() => import('./risk-form').then((m) => ({ default: m.RiskFormPage })));
const AssessmentForm = lazy(() => import('./assessments-page').then((m) => ({ default: m.AssessmentFormPage })));

export const order = 60;
export const routes: RouteObject[] = [
  { path: '/risks', element: <Guard perm="risks:read"><Register /></Guard> },
  { path: '/risks/new', element: <Guard perm="risks:write"><RiskForm /></Guard> },
  { path: '/risks/criticality', element: <Guard perm="risks:read"><Guard perm="assets:read"><Criticality /></Guard></Guard> },
  { path: '/risks/impact', element: <Guard perm="risks:read"><Impact /></Guard> },
  { path: '/risks/assessments', element: <Guard perm="risks:read"><Assessments /></Guard> },
  { path: '/risks/assessments/new', element: <Guard perm="risks:write"><AssessmentForm /></Guard> },
  { path: '/risks/assessments/:id/edit', element: <Guard perm="risks:write"><AssessmentForm /></Guard> },
  { path: '/risks/mitigation', element: <Guard perm="risks:read"><Guard perm="tasks:read"><Mitigation /></Guard></Guard> },
  { path: '/risks/acceptance', element: <Guard perm="risks:read"><Acceptance /></Guard> },
  { path: '/risks/:id/edit', element: <Guard perm="risks:write"><RiskForm /></Guard> },
  { path: '/risks/:id', element: <Guard perm="risks:read"><Detail /></Guard> },
];
