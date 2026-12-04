import type { ReactNode } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';

/**
 * Keeps legacy `?create=1` links (header Create menu, other modules) working now that creation happens on a
 * dedicated page: redirects to `to`, forwarding every other query parameter (e.g. `patch=<id>` prefills).
 */
export function CreateRedirect({ to, children }: { to: string; children: ReactNode }) {
  const [params] = useSearchParams();
  if (params.get('create') !== '1') return <>{children}</>;
  const rest = new URLSearchParams(params);
  rest.delete('create');
  const qs = rest.toString();
  return <Navigate to={qs ? `${to}?${qs}` : to} replace />;
}
