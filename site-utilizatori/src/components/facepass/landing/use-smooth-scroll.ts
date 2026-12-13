import { useEffect } from 'react';

/**
 * Inertial smooth scrolling (Lenis) for the page that calls it, removed again on unmount so the
 * other pages keep native scrolling. Skipped when the visitor prefers reduced motion.
 * In-page anchors (#fata, #final…) glide to their section.
 */
export function useSmoothScroll() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let cancelled = false;
    let lenis: { destroy: () => void } | undefined;
    const loadLenis = import.meta.env.SSR ? Promise.reject(new Error('server')) : import('lenis'); // not in the server bundle
    loadLenis
      .then(({ default: Lenis }) => {
        if (cancelled) return;
        lenis = new Lenis({ autoRaf: true, anchors: true, lerp: 0.09 });
      })
      .catch(() => undefined); // native scrolling still works
    return () => {
      cancelled = true;
      lenis?.destroy();
    };
  }, []);
}
