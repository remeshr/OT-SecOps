import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Clock, Search, Star, X } from 'lucide-react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ALL_MODULES, NAVIGATION, findModule, type NavModule } from '@/config/navigation';
import { get } from '@/lib/api';
import { fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export interface Badges { approvals: number; alerts: number; incidents: number; my_tasks: number; notifications: number; jobs: number }
export const useBadges = () => useQuery({ queryKey: ['badges'], queryFn: () => get<Badges>('/badges'), refetchInterval: 60_000, staleTime: 20_000 });

function Badge({ n, tone = 'brand', label }: { n?: number; tone?: 'brand' | 'bad'; label: string }) {
  if (!n) return null;
  return (
    <span aria-label={`${n} ${label}`} className={cn('ms-auto min-w-5 h-5 rounded-full px-1.5 text-[0.6875rem] font-semibold leading-5 text-center tabular',
      tone === 'bad' ? 'bg-danger text-white' : 'bg-primary/12 text-primary')}>{n > 99 ? '99+' : n}</span>
  );
}

function leafActive(path: string, pathname: string, exact?: boolean, match?: string[]) {
  if (exact) return pathname === path || (match ?? []).some((m) => m.length > 8 && pathname.startsWith(m));
  return pathname === path || pathname.startsWith(path + '/') || (match ?? []).some((m) => pathname.startsWith(m));
}

/** Collapsed icon rail (Metronic demo3) and expanded navigation with groups, submenus, favourites and recents. */
export function Sidebar({ expanded, onNavigate }: { expanded: boolean; onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const { can, prefs, savePrefs } = useAuth();
  const badges = useBadges();
  const [query, setQuery] = useState('');
  const current = findModule(pathname);
  // Accordion: only one module expanded at a time; follows the current module on navigation.
  const [openKey, setOpenKey] = useState<string | null>(current?.key ?? null);
  useEffect(() => { setOpenKey(current?.key ?? null); }, [current?.key]);
  const groups = useMemo(() => NAVIGATION.map((g) => ({ ...g, modules: g.modules.filter((m) => can(m.perm)) })).filter((g) => g.modules.length), [can]);
  const badgeFor = (m: NavModule) => (m.badge ? badges.data?.[m.badge] : undefined);

  const q = query.trim().toLowerCase();
  const searchResults = q
    ? ALL_MODULES.filter((m) => can(m.perm)).flatMap((m) => m.children.filter((c) => (!c.perm || can(c.perm)) && (c.title.toLowerCase().includes(q) || m.title.toLowerCase().includes(q))).map((c) => ({ m, c })))
    : [];

  if (!expanded) {
    return (
      <nav aria-label="Main navigation" className="flex flex-col items-center gap-1.5 py-3">
        {groups.map((g, gi) => (
          <div key={g.title} className="flex flex-col items-center gap-1.5">
            {gi > 0 && <span aria-hidden className="my-1 h-px w-6 bg-border" />}
            {g.modules.map((m) => {
              const active = current?.key === m.key;
              const n = badgeFor(m);
              return (
                <Tooltip key={m.key}>
                  <TooltipTrigger asChild>
                    <Link to={m.path} onClick={onNavigate} aria-label={`${m.title}${n ? ` (${n} pending)` : ''}`} aria-current={active ? 'page' : undefined}
                      className={cn('relative flex size-9 items-center justify-center rounded-full border border-transparent text-muted-foreground transition-colors',
                        'hover:bg-background hover:border-input hover:text-primary', active && 'bg-background border-input text-primary shadow-xs')}>
                      <m.icon className="size-[18px]" />
                      {!!n && <span aria-hidden className={cn('absolute -top-0.5 -end-0.5 min-w-4 h-4 rounded-full px-1 text-[0.5625rem] font-bold leading-4 text-center', m.badge === 'alerts' ? 'bg-danger text-white' : 'bg-primary text-primary-foreground')}>{n > 9 ? '9+' : n}</span>}
                    </Link>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="flex flex-col gap-0.5"><span className="font-medium">{m.title}</span><span className="text-[0.6875rem] opacity-80">{m.description}</span></TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        ))}
      </nav>
    );
  }

  const favourites = prefs.favourites ?? [];
  const recent = (prefs.recent ?? []).filter((r) => !favourites.some((f) => f.path === r.path)).slice(0, 5);
  return (
    <nav aria-label="Main navigation" className="flex flex-col gap-4 px-3 py-3 [@media(pointer:coarse)]:[&_li>a]:py-2.5 [@media(pointer:coarse)]:[&_li>button]:py-2.5 [@media(pointer:coarse)]:[&_li>ul_a]:py-2">
      <div className="relative">
        <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" aria-hidden />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search menu…" aria-label="Search menu"
          className="w-full h-8 [@media(pointer:coarse)]:h-10 rounded-md border border-input bg-background ps-8 pe-7 text-[0.8125rem] outline-none focus-visible:border-ring placeholder:text-muted-foreground" />
        {query && <button type="button" aria-label="Clear menu search" onClick={() => setQuery('')} className="absolute end-2 top-1/2 -translate-y-1/2"><X className="size-3.5 text-muted-foreground" /></button>}
      </div>

      {q ? (
        <ul className="flex flex-col gap-0.5">
          {searchResults.length === 0 && <li className="px-2 text-xs text-muted-foreground">No menu items match “{query}”.</li>}
          {searchResults.map(({ m, c }) => (
            <li key={c.path}>
              <Link to={c.path} onClick={() => { setQuery(''); onNavigate?.(); }} className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[0.8125rem] hover:bg-background">
                <m.icon className="size-4 text-muted-foreground" /><span className="truncate">{c.title}</span><span className="ms-auto text-[0.6875rem] text-muted-foreground truncate">{m.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <>
          {favourites.length > 0 && (
            <div>
              <h2 className="px-2 mb-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-muted-foreground">Favourites</h2>
              <ul className="flex flex-col gap-0.5">
                {favourites.map((f) => (
                  <li key={f.path} className="group flex items-center">
                    <Link to={f.path} onClick={onNavigate} className={cn('flex flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 text-[0.8125rem] hover:bg-background min-w-0', pathname === f.path.split('?')[0] && 'text-primary font-medium')}>
                      <Star className="size-3.5 text-warning fill-warning" aria-hidden /><span className="truncate">{f.title}</span>
                    </Link>
                    <button type="button" aria-label={`Unpin ${f.title}`} onClick={() => savePrefs({ favourites: favourites.filter((x) => x.path !== f.path) })} className="opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(pointer:coarse)]:opacity-100 [@media(pointer:coarse)]:p-2.5 p-1"><X className="size-3 text-muted-foreground" /></button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {groups.map((g) => (
            <div key={g.title}>
              <h2 className="px-2 mb-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-muted-foreground">{g.title}</h2>
              <ul className="flex flex-col gap-0.5">
                {g.modules.map((m) => {
                  const active = current?.key === m.key;
                  const isOpen = openKey === m.key;
                  const n = badgeFor(m);
                  const single = m.children.length <= 1;
                  return (
                    <li key={m.key}>
                      {single ? (
                        <NavLink to={m.path} end onClick={onNavigate} className={({ isActive }) => cn('flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[0.8125rem] font-medium hover:bg-background', isActive && 'bg-background text-primary shadow-xs border border-border')}>
                          <m.icon className="size-4" /><span className="truncate">{m.title}</span><Badge n={n} label="pending" tone={m.badge === 'alerts' ? 'bad' : 'brand'} />
                        </NavLink>
                      ) : (
                        <>
                          <button type="button" aria-expanded={isOpen} onClick={() => setOpenKey(isOpen ? null : m.key)}
                            className={cn('flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-[0.8125rem] font-medium hover:bg-background', active && 'text-primary')}>
                            <m.icon className="size-4" /><span className="truncate">{m.title}</span>
                            <Badge n={n} label="pending" tone={m.badge === 'alerts' ? 'bad' : 'brand'} />
                            <ChevronDown className={cn('size-3.5 text-muted-foreground transition-transform shrink-0', !n && 'ms-auto', isOpen && 'rotate-180')} aria-hidden />
                          </button>
                          {isOpen && (
                            <ul className="ms-[18px] mt-0.5 mb-1 flex flex-col gap-0.5 border-s border-border ps-2.5">
                              {m.children.filter((c) => !c.perm || can(c.perm)).map((c) => {
                                const a = leafActive(c.path, pathname, c.exact, c.match);
                                return (
                                  <li key={c.path}>
                                    <Link to={c.path} onClick={onNavigate} aria-current={a ? 'page' : undefined}
                                      className={cn('block rounded-md px-2 py-1 text-[0.8125rem] text-secondary-foreground hover:bg-background hover:text-foreground truncate', a && 'bg-background text-primary font-medium shadow-xs')}>
                                      {c.title}
                                    </Link>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {recent.length > 0 && (
            <div>
              <h2 className="px-2 mb-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-muted-foreground">Recently visited</h2>
              <ul className="flex flex-col gap-0.5">
                {recent.map((r) => (
                  <li key={r.path}>
                    <Link to={r.path} onClick={onNavigate} className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[0.8125rem] text-secondary-foreground hover:bg-background">
                      <Clock className="size-3.5 text-muted-foreground" aria-hidden /><span className="truncate flex-1">{r.title}</span><span className="text-[0.625rem] text-muted-foreground">{fmtRelative(r.at)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </nav>
  );
}

/** Collector / platform health summary pinned to the bottom of the sidebar. */
export function CollectorHealth({ expanded }: { expanded: boolean }) {
  const { can } = useAuth();
  const q = useQuery({
    queryKey: ['r', 'collectors', 'health'],
    queryFn: () => get<{ data: { id: string; name: string; status: string; last_heartbeat: string; is_demo: boolean }[] }>('/r/collectors', { pageSize: 100 }),
    enabled: can('integrations:read'),
    refetchInterval: 60_000,
  });
  if (!can('integrations:read')) return null;
  const rows = q.data?.data ?? [];
  const online = rows.filter((r) => r.status === 'online').length;
  const issues = rows.length - online;
  const tone = !rows.length ? 'neutral' : issues === 0 ? 'good' : online === 0 ? 'bad' : 'warn';
  const dot = { good: 'bg-success', warn: 'bg-warning', bad: 'bg-danger', neutral: 'bg-muted-foreground' }[tone];
  const label = !rows.length ? 'No collectors registered' : issues === 0 ? `All ${rows.length} collectors online` : `${issues} of ${rows.length} collectors need attention`;
  const demo = rows.some((r) => r.is_demo);
  if (!expanded) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Link to="/integrations" aria-label={label} className="mx-auto mb-3 flex size-9 items-center justify-center rounded-full hover:bg-background">
            <span className={cn('size-2.5 rounded-full', dot, tone === 'bad' && 'ots-live-dot')} />
          </Link>
        </TooltipTrigger>
        <TooltipContent side="right">{label}{demo ? ' (demonstration collectors)' : ''}</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <Link to="/integrations" className="m-3 flex items-center gap-2.5 rounded-lg border border-border bg-background px-3 py-2.5 hover:border-primary/40">
      <span className={cn('size-2.5 rounded-full shrink-0', dot)} aria-hidden />
      <span className="flex flex-col min-w-0">
        <span className="text-xs font-medium truncate">{label}</span>
        <span className="text-[0.6875rem] text-muted-foreground truncate">{demo ? 'Demonstration collectors — not live' : 'Collector & platform health'}</span>
      </span>
    </Link>
  );
}
