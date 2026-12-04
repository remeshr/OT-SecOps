import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, MailPlus, UserPlus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, errorMessage, post } from '@/lib/api';
import { useInvalidate } from '@/hooks/use-resource';
import { FormPage, FormSection } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { RefSelect } from '@/components/app/pickers';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useRoles } from './roles';
import { Callout } from './settings-kit';
import { InviteResultView, type InviteResult } from './users';

const CRUMBS = [{ title: 'Invite user' }];
const FieldError = ({ msg }: { msg?: string }) => (msg ? <p className="text-xs text-danger" role="alert">{msg}</p> : null);

/** /admin/users/invite — full-page invitation form; the one-time link is shown on the same page after sending. */
export default function InviteUserPage() {
  const roles = useRoles();
  const invalidate = useInvalidate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const ret = params.get('return');
  const backTo = ret && ret.startsWith('/') && !ret.startsWith('//') ? ret : '/admin/users?tab=invitations';
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [siteIds, setSiteIds] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<{ email: string; r: InviteResult } | null>(null);
  const invite = useMutation({
    mutationFn: () => post<InviteResult>('/admin/users/invite', { email: email.trim(), roleId, siteIds: siteIds.length ? siteIds : null, message: message.trim() || undefined }),
    onSuccess: (r) => { setResult({ email: email.trim(), r }); invalidate('users'); qc.invalidateQueries({ queryKey: ['admin'] }); window.scrollTo({ top: 0 }); },
    onError: (e) => {
      if (e instanceof ApiError && Object.keys(e.fieldErrors ?? {}).length) {
        const fe = e.fieldErrors;
        setErrors({ email: fe.email, roleId: fe.roleId ?? fe.role_id, siteIds: fe.siteIds ?? fe.site_ids, message: fe.message });
        setFormError('Please correct the highlighted fields.');
      } else { setFormError(errorMessage(e)); toast.error(errorMessage(e)); }
    },
  });
  const submit = () => {
    const e: Record<string, string> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) e.email = 'Enter a valid work email address';
    if (!roleId) e.roleId = 'Select a role';
    setErrors(e); setFormError(Object.keys(e).length ? 'Please complete the required fields.' : null);
    if (!Object.keys(e).length) invite.mutate();
  };
  const reset = () => { setEmail(''); setRoleId(''); setSiteIds([]); setMessage(''); setErrors({}); setFormError(null); setResult(null); };

  if (result) {
    return (
      <Page title="Invitation created" crumbs={CRUMBS} description={`An invitation for ${result.email} is pending until they accept it.`}
        actions={<Button variant="ghost" asChild><Link to={backTo}><ArrowLeft className="size-4" />Back</Link></Button>}>
        <Card className="max-w-3xl">
          <CardContent className="p-5 sm:p-6">
            <InviteResultView email={result.email} r={result.r} actions={<>
              <Button variant="outline" onClick={reset}><UserPlus className="size-4" />Invite another person</Button>
              <Button asChild><Link to={backTo}>Done</Link></Button>
            </>} />
          </CardContent>
        </Card>
      </Page>
    );
  }

  const role = roles.data?.find((r) => r.id === roleId);
  return (
    <FormPage title="Invite a user" crumbs={CRUMBS} backTo={backTo} onSubmit={submit} busy={invite.isPending} error={formError} submitLabel="Send invitation"
      description="The person sets their own password when accepting. Access is limited to the role and sites you choose."
      aside={<>
        <Callout tone="info" icon={<MailPlus />} title="How invitations work">A single-use link valid for 7 days is emailed to the person. If email is not configured, the link is shown here once so you can share it through a trusted channel.</Callout>
        <Callout tone="neutral" title="Least privilege">Grant the smallest role that lets the person do their job, and restrict site scope for plant-level staff.</Callout>
      </>}>
      <FormSection title="Person" description="The invitation is sent to this address.">
        <div className="flex flex-col gap-1.5 max-w-xl">
          <Label htmlFor="inv-email">Work email</Label>
          <Input id="inv-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus aria-invalid={!!errors.email || undefined} />
          <FieldError msg={errors.email} />
        </div>
      </FormSection>
      <FormSection title="Access" description="Role and site scope are enforced on the server for every request.">
        <div className="grid gap-5 md:grid-cols-2">
          <div className="flex flex-col gap-1.5 min-w-0">
            <Label htmlFor="inv-role">Role</Label>
            <Select value={roleId} onValueChange={setRoleId}>
              <SelectTrigger id="inv-role" aria-invalid={!!errors.roleId || undefined}><SelectValue placeholder={roles.isLoading ? 'Loading roles…' : 'Select a role'} /></SelectTrigger>
              <SelectContent>{(roles.data ?? []).map((r) => <SelectItem key={r.id} value={r.id}>{r.name}{r.is_system ? '' : ' (custom)'}</SelectItem>)}</SelectContent>
            </Select>
            {role && <p className="text-xs text-muted-foreground">{role.description} · {role.permissions.length} permissions</p>}
            <FieldError msg={errors.roleId} />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <Label htmlFor="inv-sites">Site scope</Label>
            <RefSelect id="inv-sites" resource="sites" multiple value={siteIds} onChange={setSiteIds} placeholder="All sites (no restriction)" />
            <p className="text-xs text-muted-foreground">Leave empty for organisation-wide access. Selecting a site includes its plants and areas.</p>
            <FieldError msg={errors.siteIds} />
          </div>
        </div>
      </FormSection>
      <FormSection title="Message" description="Optional note included in the invitation email.">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="inv-msg" className="sr-only">Personal message</Label>
          <Textarea id="inv-msg" rows={3} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="e.g. Welcome to the OT security team — please complete MFA enrolment on first sign-in." />
          <p className="text-xs text-muted-foreground text-right tabular">{message.length}/500</p>
          <FieldError msg={errors.message} />
        </div>
      </FormSection>
    </FormPage>
  );
}
