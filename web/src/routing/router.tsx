import { lazy, Suspense } from 'react';
import { createBrowserRouter, Outlet, RouterProvider, type RouteObject } from 'react-router-dom';
import { AppShell } from '@/layouts/app-shell/app-shell';
import { AiPanelProvider } from '@/providers/ai-panel-provider';
import { LiveEventsProvider } from '@/providers/live-events';
import { PageSkeleton } from '@/components/app/states';
import { RequireAuth, Splash } from './guards';
import { RouteError } from './route-error';

/**
 * Each feature module contributes routes from `src/modules/<module>/routes.tsx`:
 *   export const routes: RouteObject[]        — pages inside the authenticated shell
 *   export const publicRoutes: RouteObject[]  — pages outside the shell (sign-in, errors)
 */
type ModuleRoutes = { routes?: RouteObject[]; publicRoutes?: RouteObject[]; order?: number };
const modules = Object.values(import.meta.glob<ModuleRoutes>('../modules/*/routes.tsx', { eager: true })).sort((a, b) => (a.order ?? 50) - (b.order ?? 50));

const NotFound = lazy(() => import('@/modules/system/not-found'));

const appRoutes: RouteObject[] = modules.flatMap((m) => m.routes ?? []);
const publicRoutes: RouteObject[] = modules.flatMap((m) => m.publicRoutes ?? []);

const router = createBrowserRouter([
  {
    element: <Suspense fallback={<Splash />}><Outlet /></Suspense>,
    children: [
      ...publicRoutes,
      {
        element: (
          <RequireAuth>
            <AiPanelProvider>
              <LiveEventsProvider>
                <AppShell />
              </LiveEventsProvider>
            </AiPanelProvider>
          </RequireAuth>
        ),
        children: [{ errorElement: <RouteError />, children: [...appRoutes, { path: '*', element: <Suspense fallback={<PageSkeleton />}><NotFound /></Suspense> }] }],
      },
    ],
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
