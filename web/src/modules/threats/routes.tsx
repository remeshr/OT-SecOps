import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Navigate } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const AlertsList = lazy(() => import('./alerts-list'));
const AlertDetail = lazy(() => import('./alert-detail'));
const RulesList = lazy(() => import('./rules-list'));
const RuleDetail = lazy(() => import('./rule-detail'));
const RuleNew = lazy(() => import('./rule-form-page').then((m) => ({ default: m.RuleNewPage })));
const RuleEdit = lazy(() => import('./rule-form-page').then((m) => ({ default: m.RuleEditPage })));
const Suspicious = lazy(() => import('./category-alerts').then((m) => ({ default: m.SuspiciousActivityPage })));
const Anomalies = lazy(() => import('./category-alerts').then((m) => ({ default: m.ProtocolAnomaliesPage })));
const Intel = lazy(() => import('./intel'));

const g = (el: React.ReactNode) => <Guard perm="threats:read">{el}</Guard>;
const w = (el: React.ReactNode) => <Guard perm="threats:write">{el}</Guard>;

export const order = 40;
export const routes: RouteObject[] = [
  { path: '/threats', element: <Navigate to="/threats/alerts" replace /> },
  { path: '/threats/alerts', element: g(<AlertsList />) },
  { path: '/threats/alerts/:id', element: g(<AlertDetail />) },
  { path: '/threats/rules', element: g(<RulesList />) },
  { path: '/threats/rules/new', element: w(<RuleNew />) },
  { path: '/threats/rules/:id/edit', element: w(<RuleEdit />) },
  { path: '/threats/rules/:id', element: g(<RuleDetail />) },
  { path: '/threats/suspicious', element: g(<Suspicious />) },
  { path: '/threats/anomalies', element: g(<Anomalies />) },
  { path: '/threats/intel', element: g(<Intel />) },
];
