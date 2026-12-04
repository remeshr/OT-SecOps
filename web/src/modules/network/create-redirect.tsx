import { Navigate, useSearchParams } from 'react-router-dom';

/** Legacy `?create=1` links (header menu, other modules) → the new page, forwarding prefill params. */
export function CreateRedirect({ to }: { to: string }) {
  const [params] = useSearchParams();
  const p = new URLSearchParams(params); p.delete('create');
  const q = p.toString();
  return <Navigate to={`${to}${q ? `?${q}` : ''}`} replace />;
}
