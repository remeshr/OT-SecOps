import type { ReactNode } from 'react';
import { Clock, Construction, Lock } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { BrandLogo } from '@/components/app/brand';
import { Button } from '@/components/ui/button';

export function StatusLayout({ icon, title, children, actions }: { icon: ReactNode; title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex grow min-h-screen flex-col items-center justify-center bg-muted px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-background p-8 shadow-[var(--shadow-pop)] text-center ots-fade">
        <div className="flex justify-center mb-6"><BrandLogo /></div>
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-accent text-muted-foreground [&_svg]:size-5">{icon}</div>
        <h1 className="text-lg font-semibold text-mono">{title}</h1>
        <div className="mt-2 text-sm text-muted-foreground">{children}</div>
        {actions && <div className="mt-6 flex justify-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function AccessDeniedPage() {
  const [p] = useSearchParams();
  return (
    <StatusLayout icon={<Lock />} title="Access denied" actions={<><Button variant="outline" asChild><Link to="/">Go to dashboard</Link></Button><Button asChild><Link to="/auth/signin">Sign in as another user</Link></Button></>}>
      {p.get('reason') === 'no-org' ? 'Your account is not an active member of any organisation. Ask an administrator to invite you.' : 'You do not have permission to view this page. Access is granted by your organisation administrator.'}
    </StatusLayout>
  );
}

export function SessionExpiredPage() {
  return (
    <StatusLayout icon={<Clock />} title="Your session has expired" actions={<Button asChild><Link to="/auth/signin">Sign in again</Link></Button>}>
      For security, sessions end after a period of inactivity or when revoked. Unsaved changes may need to be re-entered.
    </StatusLayout>
  );
}

export function MaintenancePage() {
  return (
    <StatusLayout icon={<Construction />} title="Scheduled maintenance" actions={<Button variant="outline" onClick={() => window.location.reload()}>Check again</Button>}>
      OT Security Operations is temporarily unavailable while the platform is updated. Plant collectors continue to buffer observations and will resynchronise automatically. No OT systems are affected.
    </StatusLayout>
  );
}
