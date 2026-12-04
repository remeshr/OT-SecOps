import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { ForbiddenState } from '@/components/app/states';
import { Card } from '@/components/ui/card';
import { LogoMark } from '@/components/app/brand';

export function Splash() {
  return (
    <div className="flex grow min-h-screen items-center justify-center bg-muted" role="status" aria-label="Loading OT Security Operations">
      <div className="flex flex-col items-center gap-3 ots-fade">
        <LogoMark className="size-10 animate-pulse" />
        <span className="text-xs text-muted-foreground">Loading secure workspace…</span>
      </div>
    </div>
  );
}

/** Requires an authenticated session with a selected organisation. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Splash />;
  if (!me?.authenticated) {
    if (me?.needsSetup) return <Navigate to="/setup" replace />;
    if (me?.mfaPending) return <Navigate to="/auth/mfa" replace state={{ from: location }} />;
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/auth/signin?next=${next}`} replace />;
  }
  if (!me.org) return <Navigate to="/access-denied?reason=no-org" replace />;
  return <>{children}</>;
}

/** Client-side permission gate (server enforces the same rules). */
export function Guard({ perm, any, children }: { perm?: string; any?: string[]; children: ReactNode }) {
  const { can, canAny } = useAuth();
  const ok = perm ? can(perm) : any ? canAny(...any) : true;
  if (!ok) {
    return (
      <Page title="Access denied">
        <Card><ForbiddenState message={`Your role does not include ${perm ?? any?.join(' or ')}.`} /></Card>
      </Page>
    );
  }
  return <>{children}</>;
}
