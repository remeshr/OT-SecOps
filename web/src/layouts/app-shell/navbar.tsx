import { Star } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { findLeaf, findModule } from '@/config/navigation';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { HScroll } from '@/components/app/h-scroll';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * Metronic demo3 navbar: the current module's sub-navigation as an underlined tab strip.
 * On narrow screens the strip scrolls horizontally (momentum scrolling, fade masks on the edges with
 * more items, active tab kept in view); the favourite star stays pinned at the end.
 */
export function Navbar() {
  const { pathname, search } = useLocation();
  const { can, prefs, savePrefs } = useAuth();
  const mod = findModule(pathname);
  const leaf = findLeaf(pathname);
  const items = (mod?.children ?? []).filter((c) => !c.perm || can(c.perm));
  const favPath = pathname + (search && search.length < 300 ? search : '');
  const favs = prefs.favourites ?? [];
  const isFav = favs.some((f) => f.path === favPath || f.path === pathname);
  const title = leaf?.title ?? mod?.title ?? 'Page';
  return (
    <div className="flex items-stretch min-w-0 h-(--navbar-height) bg-background border-y border-border sm:border sm:rounded-t-xl">
      <div className="flex items-stretch justify-between gap-2 sm:gap-4 w-full min-w-0 ps-3 pe-1.5 sm:px-4 lg:px-6">
        <div className="flex items-stretch gap-4 min-w-0 flex-1">
          {mod && (
            <div className="hidden xl:flex items-center gap-2 pe-4 border-e border-border shrink-0">
              <mod.icon className="size-4 text-primary" aria-hidden />
              <span className="text-sm font-semibold text-mono whitespace-nowrap">{mod.title}</span>
            </div>
          )}
          <HScroll watch={[pathname, items.length]} className="flex items-stretch min-w-0 flex-1">
            <nav aria-label={`${mod?.title ?? ''} sections`} className="flex items-stretch gap-5 pe-2">
              {items.length > 1 && items.map((c) => {
                const active = leaf?.path === c.path;
                return (
                  <Link key={c.path} to={c.path} aria-current={active ? 'page' : undefined}
                    className={cn('flex items-center shrink-0 whitespace-nowrap border-b-2 border-transparent text-[0.8125rem] text-secondary-foreground transition-colors hover:text-mono',
                      active && 'border-primary text-mono font-medium')}>
                    {c.title}
                  </Link>
                );
              })}
              {items.length <= 1 && <span className="flex items-center whitespace-nowrap text-[0.8125rem] font-medium text-mono">{title}</span>}
            </nav>
          </HScroll>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" mode="icon" size="sm" aria-pressed={isFav} aria-label={isFav ? 'Remove from favourites' : 'Pin to favourites'}
                onClick={() => savePrefs({ favourites: isFav ? favs.filter((f) => f.path !== favPath && f.path !== pathname) : [...favs, { path: favPath, title }].slice(-12) })}>
                <Star className={cn('size-4', isFav && 'fill-warning text-warning')} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{isFav ? 'Unpin from favourites' : 'Pin this page to favourites'}</TooltipContent>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
