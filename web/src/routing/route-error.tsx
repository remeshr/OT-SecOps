import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Link, isRouteErrorResponse, useRouteError } from 'react-router-dom';
import { Button } from '@/components/ui/button';

/** Friendly error boundary for routes: a failing page never blanks the whole application. */
export function RouteError() {
  const err = useRouteError();
  const message = isRouteErrorResponse(err) ? `${err.status} ${err.statusText}` : err instanceof Error ? err.message : 'Unknown error';
  if (import.meta.env.DEV) console.error(err);
  return (
    <div className="px-4 lg:px-6 py-10">
      <div role="alert" className="mx-auto max-w-lg rounded-xl border border-danger/25 bg-card p-6 text-center shadow-[var(--shadow-card)]">
        <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-danger-soft text-danger"><AlertTriangle className="size-5" /></div>
        <h1 className="text-base font-semibold text-mono">This page ran into a problem</h1>
        <p className="mt-1 text-sm text-muted-foreground">The rest of the console keeps working. Reload the page or go back; the error has been logged in the browser console.</p>
        {import.meta.env.DEV && <pre className="mt-3 max-h-32 overflow-auto rounded bg-muted p-2 text-left text-xs">{message}</pre>}
        <div className="mt-4 flex flex-col sm:flex-row justify-center gap-2">
          <Button variant="outline" onClick={() => window.location.reload()}><RefreshCw className="size-4" />Reload</Button>
          <Button asChild><Link to="/">Go to dashboard</Link></Button>
        </div>
      </div>
    </div>
  );
}
