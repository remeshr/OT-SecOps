import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTheme } from 'next-themes';
import { get, patch, post, setApiSiteScope } from '@/lib/api';
import { configureFormat } from '@/lib/format';

export interface Site { id: string; parent_id: string | null; kind: 'site' | 'plant' | 'area'; code: string; name: string; timezone: string; status: string }
export interface Org { id: string; name: string; slug: string; is_demo: boolean; branding: { productName?: string; primaryColor?: string; accentColor?: string; logoUrl?: string }; timezone: string; locale: string; date_format: string; setup_completed: boolean }
export interface Me {
  authenticated: boolean;
  mfaPending?: boolean;
  needsSetup?: boolean;
  user?: { id: string; email: string; name: string; job_title?: string; department?: string; phone?: string; avatar_url?: string; timezone?: string; roleKey: string; roleName: string; mfa_enabled: boolean; preferences: Preferences; last_login_at?: string; password_changed_at?: string };
  org?: Org;
  orgs?: { id: string; name: string; is_demo: boolean; role_name: string }[];
  sites?: Site[];
  permissions?: string[];
  allSites?: boolean;
  mfaSetupRequired?: boolean;
  version?: string;
}
export interface Preferences {
  theme?: 'light' | 'dark' | 'system';
  density?: 'comfortable' | 'compact';
  reducedMotion?: 'system' | 'on' | 'off';
  timezone?: string;
  dateFormat?: string;
  language?: string;
  defaultDashboard?: string;
  defaultSite?: string;
  favourites?: { path: string; title: string }[];
  recent?: { path: string; title: string; at: number }[];
  sidebarCollapsed?: boolean;
  notifications?: Record<string, any>;
  tableColumns?: Record<string, { hidden?: string[]; order?: string[]; widths?: Record<string, number> }>;
  dashboardLayout?: any;
}

interface AuthCtx {
  me: Me | undefined;
  loading: boolean;
  user: NonNullable<Me['user']> | undefined;
  org: Org | undefined;
  sites: Site[];
  isDemo: boolean;
  productName: string;
  can: (perm: string) => boolean;
  canAny: (...perms: string[]) => boolean;
  siteScope: string | null;
  setSiteScope: (id: string | null) => void;
  switchOrg: (orgId: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<unknown>;
  prefs: Preferences;
  savePrefs: (p: Partial<Preferences>) => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);
const SCOPE_KEY = 'ots_site_scope';

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { setTheme } = useTheme();
  const meQ = useQuery({ queryKey: ['me'], queryFn: () => get<Me>('/auth/me'), staleTime: 60_000, retry: 1 });
  const me = meQ.data;
  const [siteScope, setScopeState] = useState<string | null>(null);
  const [localPrefs, setLocalPrefs] = useState<Preferences>({});
  const prefs = useMemo(() => ({ ...(me?.user?.preferences ?? {}), ...localPrefs }), [me?.user?.preferences, localPrefs]);

  // Restore site scope per organisation
  useEffect(() => {
    if (!me?.org) return;
    let stored: string | null = null;
    try { stored = localStorage.getItem(`${SCOPE_KEY}:${me.org.id}`); } catch { /* storage unavailable */ }
    const valid = stored && me.sites?.some((s) => s.id === stored) ? stored : (prefs.defaultSite && me.sites?.some((s) => s.id === prefs.defaultSite) ? prefs.defaultSite : null);
    setApiSiteScope(valid);
    setScopeState(valid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.org?.id]);

  // Branding, timezone and display preferences
  useEffect(() => {
    if (!me?.org) return;
    const root = document.documentElement;
    if (me.org.branding?.primaryColor && /^#[0-9a-f]{6}$/i.test(me.org.branding.primaryColor)) root.style.setProperty('--brand', me.org.branding.primaryColor);
    if (me.org.branding?.accentColor && /^#[0-9a-f]{6}$/i.test(me.org.branding.accentColor)) root.style.setProperty('--brand-accent', me.org.branding.accentColor);
    configureFormat({ orgTimezone: me.org.timezone, userTimezone: prefs.timezone || me.user?.timezone || null, locale: me.org.locale, dateFormat: prefs.dateFormat || me.org.date_format });
  }, [me?.org, me?.user?.timezone, prefs.timezone, prefs.dateFormat]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.density = prefs.density ?? 'comfortable';
    root.dataset.reducedMotion = prefs.reducedMotion === 'on' ? 'true' : 'false';
    if (prefs.theme) setTheme(prefs.theme);
  }, [prefs.density, prefs.reducedMotion, prefs.theme, setTheme]);

  const permSet = useMemo(() => new Set(me?.permissions ?? []), [me?.permissions]);
  const can = useCallback((p: string) => permSet.has(p), [permSet]);
  const canAny = useCallback((...ps: string[]) => ps.some((p) => permSet.has(p)), [permSet]);

  const setSiteScope = useCallback((id: string | null) => {
    if (me?.org) {
      try { if (id) localStorage.setItem(`${SCOPE_KEY}:${me.org.id}`, id); else localStorage.removeItem(`${SCOPE_KEY}:${me.org.id}`); } catch { /* ignore */ }
    }
    setApiSiteScope(id);
    setScopeState(id);
    qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
  }, [me?.org, qc]);

  const switchOrg = useCallback(async (orgId: string) => {
    await post('/auth/switch-org', { orgId });
    setApiSiteScope(null);
    setScopeState(null);
    qc.clear();
    await meQ.refetch();
  }, [qc, meQ]);

  const logout = useCallback(async () => {
    await post('/auth/logout').catch(() => {});
    qc.clear();
    window.location.href = '/auth/signin';
  }, [qc]);

  const savePrefs = useCallback(async (p: Partial<Preferences>) => {
    setLocalPrefs((x) => ({ ...x, ...p }));
    await patch('/me/preferences', p).catch(() => {});
  }, []);

  const value: AuthCtx = {
    me, loading: meQ.isLoading, user: me?.user, org: me?.org, sites: me?.sites ?? [], isDemo: !!me?.org?.is_demo,
    productName: me?.org?.branding?.productName || 'OT Security Operations',
    can, canAny, siteScope, setSiteScope, switchOrg, logout, refresh: meQ.refetch, prefs, savePrefs,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used within AuthProvider');
  return c;
}

/** Selected site record (or null for all permitted sites). */
export function useSiteScope() {
  const { siteScope, sites, setSiteScope } = useAuth();
  return { siteScope, site: sites.find((s) => s.id === siteScope) ?? null, setSiteScope, sites };
}
