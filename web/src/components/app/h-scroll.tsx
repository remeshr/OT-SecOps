import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, type HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/**
 * Tracks horizontal overflow of a scroller and exposes it as `data-fade="start end"` so the
 * `.ots-hscroll` CSS utility can show fade masks only on the edges that have more content.
 * Optionally keeps the `[aria-current=page]` / `[data-state=active]` child in view.
 */
export function useHScrollFade<T extends HTMLElement>(ref: React.RefObject<T | null>, deps: unknown[] = []) {
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const rtl = getComputedStyle(el).direction === 'rtl';
    const pos = Math.abs(el.scrollLeft);
    const atStart = pos <= 1;
    const atEnd = pos >= max - 1;
    const parts: string[] = [];
    if (max > 1 && !atStart) parts.push(rtl ? 'end' : 'start');
    if (max > 1 && !atEnd) parts.push(rtl ? 'start' : 'end');
    const v = parts.join(' ');
    if (el.dataset.fade !== v) el.dataset.fade = v;
  }, [ref]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    return () => { el.removeEventListener('scroll', update); ro?.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [update, ...deps]);

  return update;
}

/** Scrolls the active child (aria-current/aria-selected/data-state=active) into the visible part of a horizontal scroller. */
export function scrollActiveIntoView(el: HTMLElement | null) {
  if (!el) return;
  const active = el.querySelector<HTMLElement>('[aria-current="page"], [aria-selected="true"], [data-state="active"]');
  if (!active) return;
  const a = active.getBoundingClientRect();
  const c = el.getBoundingClientRect();
  if (a.left < c.left + 16 || a.right > c.right - 16) {
    el.scrollTo({ left: el.scrollLeft + (a.left - c.left) - (c.width - a.width) / 2, behavior: 'auto' });
  }
}

export interface HScrollProps extends HTMLAttributes<HTMLDivElement> {
  /** Re-evaluate fades / active item when these change (e.g. pathname, item count). */
  watch?: unknown[];
  /** Keep the active child in view when `watch` changes. */
  followActive?: boolean;
}

/** Horizontal scroller with momentum scrolling, hidden scrollbar and edge fade masks. */
export const HScroll = forwardRef<HTMLDivElement, HScrollProps>(function HScroll({ className, watch = [], followActive = true, children, ...rest }, fwd) {
  const ref = useRef<HTMLDivElement>(null);
  useImperativeHandle(fwd, () => ref.current as HTMLDivElement);
  const update = useHScrollFade(ref, watch);
  useEffect(() => {
    if (followActive) scrollActiveIntoView(ref.current);
    update();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, watch);
  return (
    <div ref={ref} className={cn('ots-hscroll', className)} {...rest}>
      {children}
    </div>
  );
});
