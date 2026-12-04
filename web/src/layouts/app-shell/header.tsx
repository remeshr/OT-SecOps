import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell, Building2, Check, CheckCheck, ChevronDown, CircleHelp, ClipboardList, Cpu, FileBarChart2, KeyRound, LogOut, MapPin, Menu, Monitor, Moon,
  PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, Scale, Settings, ShieldCheck, Siren, Sparkles, Sun, Upload, UserRound, Wrench, BellRing, ListChecks,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import { Link, useNavigate } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { fmtRelative, initials } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAiPanel } from '@/providers/ai-panel-provider';
import { useAuth, useSiteScope } from '@/providers/auth-provider';
import { useLive } from '@/providers/live-events';
import { BrandLogo } from '@/components/app/brand';
import { DemoBadge, SeverityBadge } from '@/components/app/status';
import { BP, useMediaQuery } from '@/components/app/use-media-query';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { GlobalSearch } from './global-search';
import { useBadges } from './sidebar';

/** Which header controls fit at the current width; the rest move into the account menu. */
function useHeaderLayout() {
  const sm = useMediaQuery(`(min-width: ${BP.sm}px)`);
  const md = useMediaQuery(`(min-width: ${BP.md}px)`);
  const xl = useMediaQuery(`(min-width: ${BP.xl}px)`);
  return { showOrg: sm, siteLabel: sm, showTheme: md, showSettings: md, showLive: xl };
}

function OrgSwitcher() {
  const { me, org, switchOrg } = useAuth();
  if (!org) return null;
  const orgs = me?.orgs ?? [];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="inline-flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-sm font-medium text-mono hover:bg-background max-w-32 md:max-w-44 lg:max-w-60" aria-label={`Organisation: ${org.name}. Switch organisation`}>
        <Building2 className="size-4 text-muted-foreground shrink-0" /><span className="truncate">{org.name}</span>
        {orgs.length > 1 && <ChevronDown className="size-3.5 text-muted-foreground shrink-0" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel>Organisations</DropdownMenuLabel>
        {orgs.map((o) => (
          <DropdownMenuItem key={o.id} onSelect={() => o.id !== org.id && switchOrg(o.id)}>
            <Building2 className="size-4" />
            <span className="flex flex-col flex-1 min-w-0"><span className="truncate">{o.name}</span><span className="text-xs text-muted-foreground">{o.role_name}{o.is_demo ? ' · demo' : ''}</span></span>
            {o.id === org.id && <Check className="size-4 text-primary" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SiteSelector({ iconOnly }: { iconOnly?: boolean }) {
  const { siteScope, site, setSiteScope, sites } = useSiteScope();
  const { me } = useAuth();
  const top = sites.filter((s) => s.kind === 'site');
  const childrenOf = (id: string) => sites.filter((s) => s.parent_id === id);
  const label = site ? site.name : me?.allSites ? 'All sites' : 'All permitted sites';
  return (
    <DropdownMenu>
      {iconOnly ? (
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" mode="icon" className={cn('relative hover:[&_svg]:text-primary', site && 'text-primary')} aria-label={`Site scope: ${label}. Change site`}>
            <MapPin className="size-4.5" />
            {site && <span aria-hidden className="absolute top-1 end-1 size-2 rounded-full bg-primary ring-2 ring-muted" />}
          </Button>
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger className="inline-flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-secondary-foreground hover:bg-background max-w-36 md:max-w-48 lg:max-w-56" aria-label={`Site scope: ${label}`}>
          <MapPin className="size-4 text-muted-foreground shrink-0" /><span className="truncate">{label}</span><ChevronDown className="size-3.5 text-muted-foreground shrink-0" />
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-1rem)] max-h-[70dvh] overflow-y-auto">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          <span>Site & plant scope</span>
          {iconOnly && <span className="text-xs font-normal text-muted-foreground truncate">Current: {label}</span>}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup value={siteScope ?? '__all'} onValueChange={(v) => setSiteScope(v === '__all' ? null : v)}>
          <DropdownMenuRadioItem value="__all">{me?.allSites ? 'All sites' : 'All permitted sites'}</DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          {(top.length ? top : sites).map((s) => (
            <div key={s.id}>
              <DropdownMenuRadioItem value={s.id} className="font-medium">{s.name}</DropdownMenuRadioItem>
              {childrenOf(s.id).map((p) => (
                <div key={p.id}>
                  <DropdownMenuRadioItem value={p.id} className="ps-10 text-[0.8125rem]">{p.name}</DropdownMenuRadioItem>
                  {childrenOf(p.id).map((a) => <DropdownMenuRadioItem key={a.id} value={a.id} className="ps-14 text-xs text-muted-foreground">{a.name}</DropdownMenuRadioItem>)}
                </div>
              ))}
            </div>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CreateMenu() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const items = [
    { label: 'Asset', icon: Cpu, to: '/assets?create=1', perm: 'assets:write' },
    { label: 'Import assets (CSV/Excel)', icon: Upload, to: '/assets/discovery?import=1', perm: 'assets:write' },
    { label: 'Incident', icon: Siren, to: '/incidents?create=1', perm: 'incidents:write' },
    { label: 'Task', icon: ListChecks, to: '/tasks?create=1', perm: 'tasks:write' },
    { label: 'Change request', icon: Wrench, to: '/tasks/changes?create=1', perm: 'tasks:write' },
    { label: 'Risk', icon: Scale, to: '/risks?create=1', perm: 'risks:write' },
    { label: 'Access request', icon: KeyRound, to: '/access/requests?create=1', perm: 'access:write' },
    { label: 'Report', icon: FileBarChart2, to: '/reports/builder', perm: 'reports:read' },
  ].filter((i) => can(i.perm));
  if (!items.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* Icon-only below xl (data-mode=icon gives it a 40px touch target on coarse pointers). */}
        <Button size="sm" className="h-8.5 min-w-8.5 px-2 xl:px-3" data-mode="icon" aria-label="Create new"><Plus className="size-4" /><span className="hidden xl:inline">Create</span></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>Create new</DropdownMenuLabel>
        {items.map((i) => <DropdownMenuItem key={i.label} onSelect={() => navigate(i.to)}><i.icon className="size-4" />{i.label}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface Notification { id: string; kind: string; severity: string; title: string; body?: string; link?: string; read_at?: string; created_at: string; mandatory: boolean }

/**
 * Non-modal notifications panel anchored to the bell (no overlay, page stays interactive).
 * Shows the latest items with mark-as-read; "View all" opens the full notification centre page.
 */
function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const badges = useBadges();
  const list = useQuery({ queryKey: ['notifications'], queryFn: () => get<{ data: Notification[]; unread: number }>('/notifications'), enabled: open });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['notifications'] }); qc.invalidateQueries({ queryKey: ['badges'] }); };
  const markAll = useMutation({ mutationFn: () => post('/notifications/read', {}), onSuccess: refresh });
  const markOne = (id: string) => post('/notifications/read', { ids: [id] }).then(refresh);
  const unread = badges.data?.notifications ?? 0;
  const items = (list.data?.data ?? []).slice(0, 20);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button variant="ghost" mode="icon" shape="circle" className="relative hover:[&_svg]:text-primary" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} aria-haspopup="dialog">
              <Bell className="size-4.5" />
              {unread > 0 && <span className="absolute top-0.5 end-0.5 min-w-4 h-4 rounded-full bg-danger px-1 text-[0.5625rem] font-bold leading-4 text-white tabular">{unread > 99 ? '99+' : unread}</span>}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>Notifications</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" sideOffset={8} collisionPadding={8} aria-label="Notifications"
        className="p-0 w-[min(24rem,calc(100vw-1rem))] max-h-[min(34rem,calc(100dvh-var(--header-height)-1rem))] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-mono">Notifications</h2>
            <p className="text-xs text-muted-foreground">{unread ? `${unread} unread` : 'No unread notifications'}</p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => markAll.mutate()} disabled={!unread || markAll.isPending}><CheckCheck className="size-3.5" />Mark all read</Button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {list.isLoading && <p className="p-4 text-sm text-muted-foreground">Loading…</p>}
          {list.isError && <p className="p-4 text-sm text-danger">Notifications could not be loaded.</p>}
          {list.data && items.length === 0 && <div className="p-8 text-center text-sm text-muted-foreground"><BellRing className="mx-auto mb-2 size-6" />You’re all caught up.</div>}
          <ul className="divide-y divide-border">
            {items.map((n) => (
              <li key={n.id}>
                <button type="button" className={cn('w-full text-left flex gap-3 px-4 py-3 hover:bg-accent/60', !n.read_at && 'bg-primary/[0.04]')}
                  onClick={() => { if (!n.read_at) markOne(n.id); if (n.link) { setOpen(false); navigate(n.link); } }}>
                  <span aria-hidden className={cn('mt-1.5 size-2 rounded-full shrink-0', n.read_at ? 'bg-transparent' : 'bg-primary')} />
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-2"><span className="text-sm font-medium truncate">{n.title}</span>{['critical', 'high'].includes(n.severity) && <SeverityBadge value={n.severity} />}</span>
                    {n.body && <span className="block text-xs text-muted-foreground mt-0.5 line-clamp-2">{n.body}</span>}
                    <span className="block text-[0.6875rem] text-muted-foreground mt-1">{fmtRelative(n.created_at)}{n.mandatory ? ' · mandatory' : ''}{!n.read_at && <span className="sr-only"> · unread</span>}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="border-t border-border p-2 flex gap-2">
          <Button variant="outline" size="sm" className="flex-1" asChild><Link to="/notifications" onClick={() => setOpen(false)}>View all</Link></Button>
          <Button variant="ghost" size="sm" asChild><Link to="/account/notifications" onClick={() => setOpen(false)}><Settings className="size-3.5" />Preferences</Link></Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function useThemeChoice() {
  const { theme, setTheme } = useTheme();
  const { savePrefs } = useAuth();
  return { theme: theme ?? 'system', set: (v: string) => { setTheme(v); savePrefs({ theme: v as any }); } };
}

function ThemeRadio() {
  const { theme, set } = useThemeChoice();
  return (
    <DropdownMenuRadioGroup value={theme} onValueChange={set}>
      <DropdownMenuRadioItem value="light"><Sun className="size-4" />Light</DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="dark"><Moon className="size-4" />Dark</DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="system"><Monitor className="size-4" />System</DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  );
}

function ThemeSwitcher() {
  const { theme } = useThemeChoice();
  const Icon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" mode="icon" shape="circle" className="hover:[&_svg]:text-primary" aria-label="Theme"><Icon className="size-4.5" /></Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Theme</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Appearance</DropdownMenuLabel>
        <ThemeRadio />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function useLiveRefresh() {
  const { status } = useLive();
  const qc = useQueryClient();
  const [spin, setSpin] = useState(false);
  const label = status === 'live' ? 'Live updates connected' : status === 'connecting' ? 'Connecting to live updates…' : 'Live updates disconnected — data may be stale';
  const short = status === 'live' ? 'Live' : status === 'connecting' ? 'Connecting' : 'Offline';
  const dot = status === 'live' ? 'bg-success' : status === 'connecting' ? 'bg-warning' : 'bg-danger ots-live-dot';
  const refresh = () => { setSpin(true); qc.invalidateQueries().finally(() => setTimeout(() => setSpin(false), 400)); };
  return { status, label, short, dot, spin, refresh };
}

/**
 * Account menu. On narrow screens it also hosts the controls that don't fit in the header:
 * organisation switcher (< sm), theme & settings (< md) and live-update status / refresh (< xl).
 */
function UserMenu({ layout }: { layout: ReturnType<typeof useHeaderLayout> }) {
  const { user, logout, org, me, switchOrg, can } = useAuth();
  const live = useLiveRefresh();
  if (!user) return null;
  const orgs = me?.orgs ?? [];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="shrink-0 rounded-full focus-visible:outline-2" aria-label="Account menu">
        {user.avatar_url ? <img src={user.avatar_url} alt="" className="size-9 rounded-full border-2 border-input object-cover" />
          : <span className="flex size-9 items-center justify-center rounded-full border-2 border-input bg-primary/10 text-primary text-xs font-semibold">{initials(user.name)}</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="w-64 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-var(--header-height)-1rem)] overflow-y-auto">
        <div className="flex items-center gap-3 px-2 py-2">
          <span className="flex size-9 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-semibold shrink-0">{initials(user.name)}</span>
          <div className="min-w-0"><div className="text-sm font-medium truncate">{user.name}</div><div className="text-xs text-muted-foreground truncate">{user.email}</div><div className="text-[0.6875rem] text-primary truncate">{user.roleName} · {org?.name}</div></div>
        </div>
        {!layout.showOrg && org && orgs.length > 1 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Organisation</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={org.id} onValueChange={(id) => id !== org.id && switchOrg(id)}>
              {orgs.map((o) => (
                <DropdownMenuRadioItem key={o.id} value={o.id}>
                  <span className="flex flex-col min-w-0"><span className="truncate">{o.name}</span><span className="text-xs text-muted-foreground">{o.role_name}{o.is_demo ? ' · demo' : ''}</span></span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </>
        )}
        {!layout.showLive && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); live.refresh(); }} aria-label={`${live.label}. Refresh all data`}>
              <span aria-hidden className={cn('size-2 rounded-full mx-1', live.dot)} />
              <span className="flex-1">{live.short}<span className="block text-[0.6875rem] text-muted-foreground">Refresh all data</span></span>
              <RefreshCw className={cn('size-4', live.spin && 'animate-spin')} />
            </DropdownMenuItem>
          </>
        )}
        {!layout.showTheme && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Appearance</DropdownMenuLabel>
            <ThemeRadio />
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem asChild><Link to="/account/profile"><UserRound className="size-4" />My Profile</Link></DropdownMenuItem>
          <DropdownMenuItem asChild><Link to="/account/security"><ShieldCheck className="size-4" />Account Security</Link></DropdownMenuItem>
          <DropdownMenuItem asChild><Link to="/account/preferences"><Settings className="size-4" />Preferences</Link></DropdownMenuItem>
          <DropdownMenuItem asChild><Link to="/account/notifications"><Bell className="size-4" />Notification Preferences</Link></DropdownMenuItem>
          <DropdownMenuItem asChild><Link to="/account/tasks"><ClipboardList className="size-4" />My Tasks & Approvals</Link></DropdownMenuItem>
          {!layout.showSettings && can('admin:read') && <DropdownMenuItem asChild><Link to="/admin"><Settings className="size-4" />Administration</Link></DropdownMenuItem>}
          <DropdownMenuItem asChild><Link to="/help"><CircleHelp className="size-4" />Help & Support</Link></DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => logout()} className="text-danger"><LogOut className="size-4" />Sign Out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LiveIndicator() {
  const live = useLiveRefresh();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" onClick={live.refresh}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-background px-2.5 h-8 text-xs text-muted-foreground hover:text-foreground" aria-label={`${live.label}. Refresh all data`}>
          <span className={cn('size-2 rounded-full', live.dot)} aria-hidden />
          {live.short}
          <RefreshCw className={cn('size-3.5', live.spin && 'animate-spin')} aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent>{live.label}. Click to refresh all data.</TooltipContent>
    </Tooltip>
  );
}

/**
 * Adaptive header. Budget at 320px (coarse pointer, 40px targets): menu · site · search · create · bell · AI · avatar.
 * - < 360px: brand mark hidden (the menu drawer shows it).
 * - < sm: organisation moves to the account menu; site selector becomes an icon button.
 * - < md: theme & settings move to the account menu.
 * - < lg: search is an icon button (full search field from lg).
 * - < xl: Live indicator moves to the account menu; Create is icon-only.
 */
export function Header({ sidebarExpanded, onToggleSidebar, onOpenMobileNav }: { sidebarExpanded: boolean; onToggleSidebar: () => void; onOpenMobileNav: () => void }) {
  const { isDemo, can } = useAuth();
  const ai = useAiPanel();
  const layout = useHeaderLayout();
  return (
    <header className="ots-safe-x fixed z-30 top-0 inset-x-0 h-(--header-height) bg-muted flex items-center">
      <div className="flex w-full min-w-0 items-center gap-1 sm:gap-2 pe-2 sm:pe-4 lg:pe-5">
        <div className="flex items-center shrink-0 gap-1 lg:gap-0 lg:w-(--sidebar-width) ps-2 sm:ps-3 lg:ps-0 lg:justify-center transition-[width] duration-200">
          <Button variant="ghost" mode="icon" className="lg:hidden" onClick={onOpenMobileNav} aria-label="Open navigation"><Menu className="size-4.5" /></Button>
          <Link to="/" className={cn('hidden min-[360px]:flex items-center max-sm:[&_img]:max-w-12', sidebarExpanded && 'lg:w-full lg:ps-4')} aria-label="Home">
            <BrandLogo compact={!sidebarExpanded} className={cn(!sidebarExpanded && '[&>span:last-child]:hidden')} />
          </Link>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" mode="icon" className="hidden lg:inline-flex" onClick={onToggleSidebar} aria-label={sidebarExpanded ? 'Collapse sidebar' : 'Expand sidebar'} aria-expanded={sidebarExpanded}>
              {sidebarExpanded ? <PanelLeftClose className="size-4.5" /> : <PanelLeftOpen className="size-4.5" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{sidebarExpanded ? 'Collapse sidebar' : 'Expand sidebar'}</TooltipContent>
        </Tooltip>
        <div className="flex items-center gap-1 min-w-0 flex-1">
          {layout.showOrg && <OrgSwitcher />}
          {layout.showOrg && <span className="text-muted-foreground shrink-0" aria-hidden>/</span>}
          <SiteSelector iconOnly={!layout.siteLabel} />
          {isDemo && <DemoBadge className="hidden sm:inline-flex ms-1 shrink-0" label="Demo mode" />}
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5 lg:gap-2">
          <GlobalSearch />
          {layout.showLive && <LiveIndicator />}
          <CreateMenu />
          <NotificationsBell />
          {can('ai:read') && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" mode="icon" shape="circle" onClick={ai.toggle} aria-pressed={ai.open} aria-label="AI assistant"
                  className={cn('hover:[&_svg]:text-primary', ai.open && 'bg-background border border-input text-primary')}><Sparkles className="size-4.5" /></Button>
              </TooltipTrigger>
              <TooltipContent>AI assistant</TooltipContent>
            </Tooltip>
          )}
          {layout.showTheme && <ThemeSwitcher />}
          {layout.showSettings && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" mode="icon" shape="circle" asChild className="hover:[&_svg]:text-primary">
                  <Link to={can('admin:read') ? '/admin' : '/account/preferences'} aria-label="Settings"><Settings className="size-4.5" /></Link>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Settings</TooltipContent>
            </Tooltip>
          )}
          <UserMenu layout={layout} />
        </div>
      </div>
    </header>
  );
}
