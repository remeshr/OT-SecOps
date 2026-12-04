import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const NetworkMap = lazy(() => import('./map/network-map'));
const Flows = lazy(() => import('./flows/flows-page'));
const FlowForm = lazy(() => import('./flows/flow-form-page'));
const FlowDetail = lazy(() => import('./flows/flow-detail'));
const Zones = lazy(() => import('./zones-page'));
const ZoneDetail = lazy(() => import('./zone-detail').then((m) => ({ default: m.ZoneDetailPage })));
const ConduitDetail = lazy(() => import('./zone-detail').then((m) => ({ default: m.ConduitDetailPage })));
const ZoneForm = lazy(() => import('./zone-forms').then((m) => ({ default: m.ZoneFormPage })));
const ConduitForm = lazy(() => import('./zone-forms').then((m) => ({ default: m.ConduitFormPage })));
const Segmentation = lazy(() => import('./segmentation-page'));
const DeviationDetail = lazy(() => import('./deviation-detail'));
const PolicyForm = lazy(() => import('./policy-form-page'));
const Unknown = lazy(() => import('./unknown-page'));
const UnknownAsset = lazy(() => import('./unknown-asset-page'));

export const order = 11;
export const routes: RouteObject[] = [
  { path: '/network/map', element: <Guard perm="network:read"><NetworkMap /></Guard> },
  { path: '/network/flows', element: <Guard perm="network:read"><Flows /></Guard> },
  { path: '/network/flows/new', element: <Guard perm="network:write"><FlowForm /></Guard> },
  { path: '/network/flows/:id', element: <Guard perm="network:read"><FlowDetail /></Guard> },
  { path: '/network/zones', element: <Guard perm="network:read"><Zones /></Guard> },
  { path: '/network/zones/new', element: <Guard perm="network:write"><ZoneForm /></Guard> },
  { path: '/network/zones/conduits/new', element: <Guard perm="network:write"><ConduitForm /></Guard> },
  { path: '/network/zones/conduits/:id/edit', element: <Guard perm="network:write"><ConduitForm /></Guard> },
  { path: '/network/zones/conduits/:id', element: <Guard perm="network:read"><ConduitDetail /></Guard> },
  { path: '/network/zones/:id/edit', element: <Guard perm="network:write"><ZoneForm /></Guard> },
  { path: '/network/zones/:id', element: <Guard perm="network:read"><ZoneDetail /></Guard> },
  { path: '/network/segmentation', element: <Guard perm="network:read"><Segmentation /></Guard> },
  { path: '/network/segmentation/policies/new', element: <Guard perm="network:write"><PolicyForm /></Guard> },
  { path: '/network/segmentation/policies/:id/edit', element: <Guard perm="network:write"><PolicyForm /></Guard> },
  { path: '/network/segmentation/:id', element: <Guard perm="network:read"><DeviationDetail /></Guard> },
  { path: '/network/unknown', element: <Guard perm="network:read"><Unknown /></Guard> },
  { path: '/network/unknown/endpoints/:ip/asset', element: <Guard perm="assets:write"><UnknownAsset /></Guard> },
];
