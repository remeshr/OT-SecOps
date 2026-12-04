import { Fragment, type ReactNode, useEffect } from 'react';
import { ChevronRight, RefreshCw } from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import { Link, useLocation } from 'react-router-dom';
import { findLeaf, findModule } from '@/config/navigation';
import { fmtDateTime, fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export interface Crumb { title: string; path?: string }

export function useBreadcrumbs(extra?: Crumb[]): Crumb[] {
  const { pathname } = useLocation();
  const mod = findModule(pathname);
  const leaf = findLeaf(pathname);
  const crumbs: Crumb[] = [{ title: 'Home', path: '/' }];
  if (mod && mod.key !== 'dashboard') crumbs.push({ title: mod.title, path: mod.path });
  if (leaf && leaf.title !== mod?.title && !(mod?.key === 'dashboard')) crumbs.push({ title: leaf.title, path: leaf.path });
  if (extra) crumbs.push(...extra);
  // de-duplicate consecutive equal titles
  return crumbs.filter((c, i) => i === 0 || c.title !== crumbs[i - 1].title);
}

/**
 * Breadcrumb trail. Every crumb truncates; on phones (< sm) the middle crumbs collapse to an ellipsis so
 * only Home, the parent and the current page are shown.
 */
export function Breadcrumbs({ items }: { items: Crumb[] }) {
  const collapsible = (i: number) => items.length > 3 && i > 0 && i < items.length - 2;
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-muted-foreground min-w-0 overflow-hidden">
      {items.map((c, i) => {
        const last = i === items.length - 1;
        const hide = collapsible(i);
        return (
          <Fragment key={i}>
            {c.path && !last ? (
              <Link to={c.path} className={cn('hover:text-primary truncate shrink max-w-[40vw] sm:max-w-64 py-1 sm:py-0', hide && 'max-sm:hidden')}>{c.title}</Link>
            ) : (
              <span aria-current={last ? 'page' : undefined} className={cn('truncate min-w-0', last && 'text-foreground font-medium', hide && 'max-sm:hidden')}>{c.title}</span>
            )}
            {i === 0 && items.length > 3 && <span aria-hidden className="sm:hidden flex items-center gap-1 shrink-0"><ChevronRight className="size-3 opacity-60" />…</span>}
            {!last && <ChevronRight className={cn('size-3 shrink-0 opacity-60', hide && 'max-sm:hidden')} aria-hidden />}
          </Fragment>
        );
      })}
    </nav>
  );
}

/** Records recently visited pages for the sidebar "Recent" list. */
function useTrackRecent(title: string) {
  const { pathname, search } = useLocation();
  const { prefs, savePrefs, user } = useAuth();
  useEffect(() => {
    if (!user || !title) return;
    const path = pathname + (search && search.length < 300 ? search : '');
    const recent = (prefs.recent ?? []).filter((r) => r.path.split('?')[0] !== pathname);
    const next = [{ path, title, at: Date.now() }, ...recent].slice(0, 8);
    const t = setTimeout(() => savePrefs({ recent: next }), 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, title, user?.id]);
}

export interface PageProps {
  title: string;
  description?: ReactNode;
  crumbs?: Crumb[];
  /** Replace the auto breadcrumb trail entirely */
  breadcrumbs?: Crumb[];
  actions?: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Hide the heading block (e.g. dashboards with their own hero) */
  bare?: boolean;
  track?: boolean;
}

export function Page({ title, description, crumbs, breadcrumbs, actions, meta, children, className, bare, track = true }: PageProps) {
  const { productName } = useAuth();
  const auto = useBreadcrumbs(crumbs);
  useTrackRecent(track ? title : '');
  return (
    <div className={cn('ots-page flex flex-col gap-4 sm:gap-5 px-3 sm:px-4 lg:px-6 pb-6 min-w-0', className)}>
      <Helmet><title>{`${title} · ${productName}`}</title></Helmet>
      {!bare && (
        <header className="flex flex-col gap-3 min-w-0 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 flex flex-col gap-1.5">
            <Breadcrumbs items={breadcrumbs ?? auto} />
            <div className="flex items-center gap-x-2.5 gap-y-1.5 flex-wrap min-w-0">
              <h1 className="min-w-0 text-lg sm:text-xl font-semibold tracking-tight text-mono break-words [overflow-wrap:anywhere]">{title}</h1>
              {meta}
            </div>
            {description && <div className="text-sm text-muted-foreground max-w-3xl break-words">{description}</div>}
          </div>
          {/* Actions wrap; on phones direct button children share the row and grow to comfortable full-width targets. */}
          {actions && <div className="ots-page-actions flex items-center gap-2 flex-wrap min-w-0 lg:shrink-0 lg:justify-end max-sm:[&>[data-slot=button]:not([data-mode=icon])]:flex-1 max-sm:[&>[data-slot=button]:not([data-mode=icon])]:min-w-[8.5rem] max-sm:[&>[data-slot=dropdown-menu-trigger]:not([data-mode=icon])]:flex-1">{actions}</div>}
        </header>
      )}
      {children}
    </div>
  );
}

export function Freshness({ at, onRefresh, refreshing, label = 'Updated' }: { at?: string | Date | null; onRefresh?: () => void; refreshing?: boolean; label?: string }) {
  return (
    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="tabular">{at ? `${label} ${fmtRelative(at)}` : 'Not yet loaded'}</span>
        </TooltipTrigger>
        {at && <TooltipContent>{fmtDateTime(at, undefined, true)}</TooltipContent>}
      </Tooltip>
      {onRefresh && (
        <Button variant="ghost" mode="icon" size="sm" onClick={onRefresh} aria-label="Refresh data" disabled={refreshing}>
          <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
        </Button>
      )}
    </div>
  );
}

export function Section({ title, description, actions, children, className }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex flex-col gap-3', className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            {title && <h2 className="text-base font-semibold text-mono">{title}</h2>}
            {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
