import { useEffect, useRef, useState } from 'react';

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.reducedMotion === 'true'));
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(!!mq?.matches || document.documentElement.dataset.reducedMotion === 'true');
    mq?.addEventListener?.('change', update);
    const obs = new MutationObserver(update);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-reduced-motion'] });
    return () => { mq?.removeEventListener?.('change', update); obs.disconnect(); };
  }, []);
  return reduced;
}

/** Restrained scroll reveal: adds data-visible once the element enters the viewport (never replays). */
export function useInView<T extends HTMLElement>(rootMargin = '0px 0px -40px 0px') {
  const ref = useRef<T>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    if (!('IntersectionObserver' in window)) { setVisible(true); return; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setVisible(true); io.disconnect(); }
    }, { rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [rootMargin, visible]);
  return { ref, visible };
}

const played = new Set<string>();
/** Returns true the first time a key is seen in this session — used to animate initial load only once. */
export function useFirstLoad(key: string) {
  const [first] = useState(() => !played.has(key));
  useEffect(() => { played.add(key); }, [key]);
  return first;
}
