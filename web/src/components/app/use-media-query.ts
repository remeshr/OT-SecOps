import { useSyncExternalStore } from 'react';

/** Breakpoints matching Tailwind's defaults (px). */
export const BP = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 } as const;

/** Subscribes to a CSS media query; re-renders when it starts/stops matching. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => {};
      const mql = window.matchMedia(query);
      mql.addEventListener('change', cb);
      return () => mql.removeEventListener('change', cb);
    },
    () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false),
    () => false,
  );
}

/** True below the `sm` breakpoint (phones in portrait, 320–639px). */
export const usePhone = () => useMediaQuery(`(max-width: ${BP.sm - 0.02}px)`);
/** True from the `lg` breakpoint (laptops, tablets in landscape ≥1024px) — the desktop shell with a fixed sidebar. */
export const useDesktopShell = () => useMediaQuery(`(min-width: ${BP.lg}px)`);
/** True from the `xl` breakpoint (≥1280px) — wide enough for the expanded sidebar by default. */
export const useWide = () => useMediaQuery(`(min-width: ${BP.xl}px)`);
