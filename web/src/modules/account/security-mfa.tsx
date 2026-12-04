import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ShieldCheck, Smartphone } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Callout } from '../admin/settings-kit';
import { MfaEnrol } from './security';

/** /account/security/mfa — authenticator enrolment (QR code, verification, recovery codes) as a full page. */
export default function MfaEnrolmentPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user, me, refresh } = useAuth();
  const moving = !!user?.mfa_enabled;
  return (
    <Page title={moving ? 'Move two-step verification to a new device' : 'Set up two-step verification'} crumbs={[{ title: 'Account Security', path: '/account/security' }, { title: 'Authenticator app' }]}
      description="A time-based code from an authenticator app is required at each sign-in, in addition to your password."
      actions={!me?.mfaSetupRequired && <Button variant="ghost" asChild><Link to="/account/security"><ArrowLeft className="size-4" />Back</Link></Button>}>
      {me?.mfaSetupRequired && <Callout tone="warn" title="Your organisation requires two-step verification">Finish this setup to continue using OT Security Operations.</Callout>}
      {moving && <Callout tone="info" title="Replacing your authenticator">Completing this issues a new key and new recovery codes. The old authenticator entry and recovery codes stop working.</Callout>}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px] max-w-6xl">
        <Card className="min-w-0">
          <CardContent className="p-4 sm:p-6">
            <MfaEnrol autoStart onDone={() => {
              refresh(); qc.invalidateQueries({ queryKey: ['me'] });
              toast.success('Two-step verification is enabled');
              navigate('/account/security', { replace: true });
            }} />
          </CardContent>
        </Card>
        <aside className="flex flex-col gap-3">
          <Callout tone="neutral" icon={<Smartphone />} title="Supported apps">Any TOTP authenticator works: Microsoft Authenticator, Google Authenticator, 1Password, Authy and others.</Callout>
          <Callout tone="neutral" icon={<ShieldCheck />} title="Recovery codes">After verifying you receive single-use recovery codes. Store them in a password manager — they are shown only once.</Callout>
        </aside>
      </div>
    </Page>
  );
}
