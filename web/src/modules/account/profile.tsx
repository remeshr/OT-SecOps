import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Building2, Camera, IdCard, ShieldCheck, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, patch } from '@/lib/api';
import { fmtDateTime, initials } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { Pill } from '@/components/app/status';
import { ImageInput, type ImageInputFiles } from '@/components/image-input';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DraftBar, SettingRow, SettingsCard } from '../admin/settings-kit';
import { TimezoneSelect } from '../admin/organisation';

/** Downscale an image to a square avatar (max 256 px) so the stored data URL stays small. */
async function toAvatar(dataUrl: string): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const size = Math.min(256, img.width, img.height);
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const s = Math.min(img.width, img.height);
  c.getContext('2d')!.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
  return c.toDataURL('image/jpeg', 0.86);
}

export default function ProfilePage() {
  const { user, org, sites, me, refresh } = useAuth();
  const orgs = me?.orgs;
  const blank = { name: '', job_title: '', department: '', phone: '', timezone: '' as string | null, avatar_url: '' as string | null };
  const [draft, setDraft] = useState(blank);
  const [base, setBase] = useState(blank);
  useEffect(() => {
    if (!user) return;
    const v = { name: user.name ?? '', job_title: user.job_title ?? '', department: user.department ?? '', phone: user.phone ?? '', timezone: user.timezone ?? null, avatar_url: user.avatar_url ?? null };
    setDraft(v); setBase(v);
  }, [user]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  const save = useMutation({
    mutationFn: () => patch('/me/profile', { ...draft, job_title: draft.job_title || null, department: draft.department || null, phone: draft.phone || null }),
    onSuccess: () => { toast.success('Profile updated'); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const onImage = async (files: ImageInputFiles) => {
    const f = files[0];
    if (!f?.dataURL) return;
    if (f.file && f.file.size > 5 * 1024 * 1024) { toast.error('Choose an image smaller than 5 MB'); return; }
    try { setDraft((d) => ({ ...d, avatar_url: null })); const a = await toAvatar(f.dataURL); setDraft((d) => ({ ...d, avatar_url: a })); }
    catch { toast.error('This image could not be read. Use PNG, JPEG or WebP.'); }
  };
  const scopeSites = me?.allSites ? null : sites.filter((s) => s.kind === 'site');

  return (
    <Page title="My Profile" description="How you appear to colleagues in assignments, approvals and the audit log.">
      <div className="grid gap-5 max-w-4xl">
        <SettingsCard title="Personal details" icon={<IdCard />}>
          <SettingRow label="Photo" help="PNG, JPEG or WebP. Cropped to a square and resized on your device before upload.">
            <ImageInput value={[]} onChange={onImage} acceptType={['png', 'jpg', 'jpeg', 'webp']}>
              {({ onImageUpload, dragProps, isDragging }) => (
                <div className="flex items-center gap-4">
                  <div {...dragProps} className={`relative size-20 rounded-full border ${isDragging ? 'border-primary ring-2 ring-primary/30' : 'border-border'} overflow-hidden bg-primary/10 flex items-center justify-center`}>
                    {draft.avatar_url ? <img src={draft.avatar_url} alt="Your profile photo" className="size-full object-cover" /> : <span className="text-xl font-semibold text-primary" aria-hidden>{initials(draft.name)}</span>}
                  </div>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={onImageUpload}><Camera className="size-3.5" />{draft.avatar_url ? 'Change' : 'Upload'}</Button>
                    {draft.avatar_url && <Button type="button" variant="ghost" size="sm" className="text-danger" onClick={() => setDraft({ ...draft, avatar_url: null })}><Trash2 className="size-3.5" />Remove</Button>}
                  </div>
                </div>
              )}
            </ImageInput>
          </SettingRow>
          <SettingRow label="Full name" htmlFor="p-name" error={draft.name.trim().length < 2 ? 'Enter your name' : undefined}><Input id="p-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={120} autoComplete="name" /></SettingRow>
          <SettingRow label="Email" help="Your sign-in identity. Ask an administrator to change it."><Input value={user?.email ?? ''} readOnly disabled /></SettingRow>
          <SettingRow label="Job title" htmlFor="p-title"><Input id="p-title" value={draft.job_title} onChange={(e) => setDraft({ ...draft, job_title: e.target.value })} maxLength={120} autoComplete="organization-title" /></SettingRow>
          <SettingRow label="Department" htmlFor="p-dept"><Input id="p-dept" value={draft.department} onChange={(e) => setDraft({ ...draft, department: e.target.value })} maxLength={120} /></SettingRow>
          <SettingRow label="Phone" htmlFor="p-phone" help="Used for escalation during incidents."><Input id="p-phone" type="tel" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} maxLength={40} autoComplete="tel" /></SettingRow>
          <SettingRow label="Timezone" htmlFor="p-tz" help={`Leave on the organisation default (${org?.timezone ?? 'UTC'}) unless you work in another zone.`}>
            <TimezoneSelect id="p-tz" value={draft.timezone} onChange={(v) => setDraft({ ...draft, timezone: v })} allowEmpty={`Organisation default (${org?.timezone ?? 'UTC'})`} />
          </SettingRow>
        </SettingsCard>

        <SettingsCard title="Access" icon={<ShieldCheck />} description="Assigned by your administrator. Contact them if you need different access."
          actions={<Button size="sm" variant="ghost" asChild><Link to="/help#support">Request a change</Link></Button>}>
          <SettingRow label="Role in this organisation"><span className="text-sm font-medium">{user?.roleName}</span></SettingRow>
          <SettingRow label="Site scope">{scopeSites === null ? <span className="text-sm">All sites</span> : <span className="flex flex-wrap gap-1">{scopeSites.map((s) => <Pill key={s.id} tone="neutral" icon={false}>{s.name}</Pill>)}</span>}</SettingRow>
          <SettingRow label="Permissions"><span className="text-sm text-muted-foreground">{me?.permissions?.length ?? 0} permissions through your role</span></SettingRow>
          {(orgs?.length ?? 0) > 1 && (
            <SettingRow label="Organisations"><ul className="flex flex-col gap-1 text-sm">{orgs!.map((o) => <li key={o.id} className="flex items-center gap-2"><Building2 className="size-3.5 text-muted-foreground" aria-hidden />{o.name}<span className="text-xs text-muted-foreground">· {o.role_name}</span>{o.is_demo && <Pill tone="warn" icon={false}>Demo</Pill>}</li>)}</ul></SettingRow>
          )}
          <SettingRow label="Last sign-in"><span className="text-sm">{fmtDateTime(user?.last_login_at)}</span></SettingRow>
        </SettingsCard>
      </div>
      <DraftBar dirty={dirty} saving={save.isPending} onSave={() => { if (draft.name.trim().length >= 2) save.mutate(); }} onReset={() => setDraft(base)} />
    </Page>
  );
}
