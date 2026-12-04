import { Suspense, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { onApiFailure } from '@/lib/api';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAiPanel } from '@/providers/ai-panel-provider';
import { useAuth } from '@/providers/auth-provider';
import { useLive } from '@/providers/live-events';
import { AiPanel } from '@/components/ai/ai-panel';
import { PageSkeleton, StaleBanner } from '@/components/app/states';
import { useDesktopShell, useWide } from '@/components/app/use-media-query';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Header } from './header';
import { Navbar } from './navbar';
import { CollectorHealth, Sidebar } from './sidebar';

/**
 * Application shell based on Metronic demo3: muted canvas, fixed header, icon rail sidebar
 * (expandable to a full grouped menu), module navbar and a rounded content card.
 * The AI assistant opens as a resizable right-hand panel without leaving the page.
 *
 * Responsive behaviour:
 * - < 1024px (phones, portrait tablets): no fixed sidebar; navigation lives in the drawer opened from the header.
 * - 1024–1279px (landscape tablets, small laptops): icon rail by default (user can expand).
 * - ≥ 1280px: expanded grouped menu by default.
 * - < 640px: the content card goes edge-to-edge (no side margins, square corners) to maximise usable width.
 */
export function AppShell() {
  const { prefs, savePrefs, isDemo, productName, me } = useAuth();
  const ai = useAiPanel();
  const { status } = useLive();
  // The AI panel switches to its full-width overlay below 992px (useIsMobile); keep the reserved width in sync with it.
  const aiOverlay = useIsMobile();
  const desktopShell = useDesktopShell();
  const wide = useWide();
  const { pathname } = useLocation();
  const [mobileNav, setMobileNav] = useState(false);
  const [offline, setOffline] = useState(false);
  const expanded = desktopShell && (prefs.sidebarCollapsed === undefined ? wide : !prefs.sidebarCollapsed);
  const sidebarWidth = desktopShell ? (expanded ? 256 : 58) : 0;
  const aiWidth = ai.open && !aiOverlay ? (ai.expanded ? Math.min(900, window.innerWidth * 0.55) : ai.width) : 0;

  useEffect(() => onApiFailure((e) => {
    if (e.status === 0) setOffline(true);
    if (e.status === 401 && !pathname.startsWith('/auth')) window.location.href = '/session-expired';
  }), [pathname]);
  useEffect(() => { if (status === 'live') setOffline(false); }, [status]);
  useEffect(() => { setMobileNav(false); }, [pathname]);
  useEffect(() => { if (desktopShell) setMobileNav(false); }, [desktopShell]);
  // Scroll to top on route change (but preserve when only query/search changes)
  // (the window is the scroll container; #main-scroll is kept for pages that target it)
  useEffect(() => { window.scrollTo({ top: 0 }); document.getElementById('main-scroll')?.scrollTo({ top: 0 }); }, [pathname]);

  return (
    <div
      className="ots-safe-x flex grow min-w-0 min-h-dvh"
      style={{ ['--header-height' as any]: '58px', ['--sidebar-width' as any]: `${sidebarWidth}px`, ['--navbar-height' as any]: '52px', ['--ai-width' as any]: `${aiWidth}px` }}
    >
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <Header sidebarExpanded={expanded} onToggleSidebar={() => savePrefs({ sidebarCollapsed: expanded })} onOpenMobileNav={() => setMobileNav(true)} />

      {desktopShell && (
        <aside aria-label="Sidebar" className="fixed z-20 top-(--header-height) bottom-0 start-[env(safe-area-inset-left)] w-(--sidebar-width) flex flex-col transition-[width] duration-200">
          <div className="kt-scrollable-y-auto grow min-h-0">
            <Sidebar expanded={expanded} />
          </div>
          <CollectorHealth expanded={expanded} />
        </aside>
      )}
      {!desktopShell && (
        <Sheet open={mobileNav} onOpenChange={setMobileNav}>
          <SheetContent side="left" className="p-0 gap-0 w-[min(18rem,85vw)] bg-muted flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <SheetDescription className="sr-only">{productName} main navigation</SheetDescription>
            <div className="flex-1 overflow-y-auto overscroll-contain pt-4"><Sidebar expanded onNavigate={() => setMobileNav(false)} /></div>
            <CollectorHealth expanded />
          </SheetContent>
        </Sheet>
      )}

      <div className="flex grow flex-col min-w-0 pt-(--header-height) lg:ps-(--sidebar-width) transition-[padding] duration-200" style={{ paddingInlineEnd: aiWidth ? aiWidth + 8 : undefined }}>
        <div className="flex grow flex-col min-w-0 mx-0 sm:mx-3 lg:mx-0 lg:me-5 sm:mb-5">
          <Navbar />
          <div className="flex grow flex-col min-w-0 min-h-0 bg-background border-b border-border sm:border-x sm:rounded-b-xl">
            {(offline || status === 'disconnected') && (
              <div className="px-3 sm:px-4 lg:px-6 pt-4 no-print">
                <StaleBanner title="Connection to the server was interrupted" tone="warn">Displayed data may be stale. Actions will not be reported as successful until the server confirms them.</StaleBanner>
              </div>
            )}
            {/* overflow-x-clip (not hidden) so position:sticky descendants keep working while wide content can't push the page sideways. */}
            <main id="main-content" tabIndex={-1} className="grow min-w-0 pt-4 sm:pt-6 outline-none overflow-x-clip" aria-live="off">
              <div id="main-scroll" className="min-w-0">
                <Suspense fallback={<PageSkeleton />}>
                  <Outlet />
                </Suspense>
              </div>
            </main>
            <footer className={cn('no-print flex flex-col md:flex-row items-center justify-between gap-2 px-3 sm:px-4 lg:px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border text-xs text-muted-foreground text-center md:text-start')}>
              <span className="min-w-0">{productName} v{me?.version ?? '1.0.0'} · {isDemo ? 'Demonstration environment — synthetic data, no commands are sent to OT systems.' : 'Operational technology security management'}</span>
              <nav className="flex flex-wrap justify-center gap-x-4 gap-y-1" aria-label="Footer">
                <a href="/help" className="hover:text-primary py-1">Help</a>
                <a href="/admin/health" className="hover:text-primary py-1">Platform status</a>
                <a href="/admin/audit-logs" className="hover:text-primary py-1">Audit</a>
              </nav>
            </footer>
          </div>
        </div>
      </div>
      <AiPanel />
    </div>
  );
}
