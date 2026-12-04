import type { ReactNode } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';

/**
 * Keeps legacy deep links such as `/vulnerabilities?create=1` (header Create menu, other modules) working by
 * redirecting them to the dedicated page. Remaining query parameters (prefills) are forwarded.
 */
export function FlagRedirect({ flags, children }: { flags: Record<string, string>; children: ReactNode }) {
  const [params] = useSearchParams();
  const hit = Object.keys(flags).find((f) => params.get(f) === '1');
  if (!hit) return <>{children}</>;
  const rest = new URLSearchParams(params);
  rest.delete(hit);
  const qs = rest.toString();
  return <Navigate to={`${flags[hit]}${qs ? `?${qs}` : ''}`} replace />;
}
