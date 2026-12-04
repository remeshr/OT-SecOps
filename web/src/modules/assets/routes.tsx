import { lazy } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Guard } from '@/routing/guards';

const AssetsList = lazy(() => import('./assets-list'));
const AssetDetail = lazy(() => import('./asset-detail'));
const Discovery = lazy(() => import('./discovery/discovery-page'));
const ImportsList = lazy(() => import('./imports/imports-list'));
const ImportDetail = lazy(() => import('./imports/import-detail'));
const Sites = lazy(() => import('./sites/sites-page'));
const SiteDetail = lazy(() => import('./sites/site-detail'));
const Groups = lazy(() => import('./groups-page'));
const Categories = lazy(() => import('./categories-page'));
const Owners = lazy(() => import('./owners-page'));
const Lifecycle = lazy(() => import('./lifecycle-page'));
const SiteForm = lazy(() => import('./sites/site-form-page'));
const GroupForm = lazy(() => import('./groups-page').then((m) => ({ default: m.GroupFormPage })));
const AssessmentRequest = lazy(() => import('./discovery/discovery-forms').then((m) => ({ default: m.AssessmentRequestPage })));
const RegisterCollector = lazy(() => import('./discovery/discovery-forms').then((m) => ({ default: m.RegisterCollectorPage })));
const IdentifyAsset = lazy(() => import('./discovery/triage-pages').then((m) => ({ default: m.IdentifyAssetPage })));
const ApproveAsset = lazy(() => import('./discovery/triage-pages').then((m) => ({ default: m.ApproveAssetPage })));
const AssetCreate = lazy(() => import('./asset-form-pages').then((m) => ({ default: m.AssetCreatePage })));
const AssetEdit = lazy(() => import('./asset-form-pages').then((m) => ({ default: m.AssetEditPage })));
const AssetLifecycleEdit = lazy(() => import('./asset-form-pages').then((m) => ({ default: m.AssetLifecycleEditPage })));
const CategoryForm = lazy(() => import('./asset-form-pages').then((m) => ({ default: m.CategoryFormPage })));

export const order = 10;
export const routes: RouteObject[] = [
  { path: '/assets', element: <Guard perm="assets:read"><AssetsList /></Guard> },
  { path: '/assets/new', element: <Guard perm="assets:write"><AssetCreate /></Guard> },
  { path: '/assets/discovery', element: <Guard perm="assets:read"><Discovery /></Guard> },
  { path: '/assets/discovery/assessments/new', element: <Guard perm="assets:read"><AssessmentRequest /></Guard> },
  { path: '/assets/discovery/collectors/new', element: <Guard perm="assets:read"><RegisterCollector /></Guard> },
  { path: '/assets/sites', element: <Guard perm="assets:read"><Sites /></Guard> },
  { path: '/assets/sites/new', element: <Guard perm="assets:read"><SiteForm /></Guard> },
  { path: '/assets/sites/:id/edit', element: <Guard perm="assets:read"><SiteForm /></Guard> },
  { path: '/assets/sites/:id', element: <Guard perm="assets:read"><SiteDetail /></Guard> },
  { path: '/assets/groups', element: <Guard perm="assets:read"><Groups /></Guard> },
  { path: '/assets/groups/new', element: <Guard perm="assets:write"><GroupForm /></Guard> },
  { path: '/assets/groups/:id/edit', element: <Guard perm="assets:write"><GroupForm /></Guard> },
  { path: '/assets/groups/:id', element: <Guard perm="assets:read"><Groups /></Guard> },
  { path: '/assets/:id/identify', element: <Guard perm="assets:write"><IdentifyAsset /></Guard> },
  { path: '/assets/:id/approve', element: <Guard perm="assets:write"><ApproveAsset /></Guard> },
  { path: '/assets/categories', element: <Guard perm="assets:read"><Categories /></Guard> },
  { path: '/assets/categories/new', element: <Guard perm="assets:write"><CategoryForm /></Guard> },
  { path: '/assets/categories/:id/edit', element: <Guard perm="assets:write"><CategoryForm /></Guard> },
  { path: '/assets/categories/:id', element: <Guard perm="assets:read"><Categories /></Guard> },
  { path: '/assets/owners', element: <Guard perm="assets:read"><Owners /></Guard> },
  { path: '/assets/owners/:id', element: <Guard perm="assets:read"><Owners /></Guard> },
  { path: '/assets/lifecycle', element: <Guard perm="assets:read"><Lifecycle /></Guard> },
  { path: '/assets/:id/edit', element: <Guard perm="assets:write"><AssetEdit /></Guard> },
  { path: '/assets/:id/lifecycle', element: <Guard perm="assets:write"><AssetLifecycleEdit /></Guard> },
  { path: '/assets/:id', element: <Guard perm="assets:read"><AssetDetail /></Guard> },
  { path: '/imports', element: <Guard perm="assets:read"><ImportsList /></Guard> },
  { path: '/imports/:id', element: <Guard perm="assets:read"><ImportDetail /></Guard> },
];
