import { useEffect, useRef } from 'react';

/**
 * Rotating particle sphere with a horizontal scan band (identity metaphor).
 * Canvas 2D only; pauses off-screen and respects reduced motion. SSR-safe (runs in effect).
 */
export function DotSphere({ className, points = 2800 }: { className?: string; points?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const pts: [number, number, number][] = [];
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < points; i++) {
      const y = 1 - (i / (points - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      const th = golden * i;
      const jitter = 1 + ((Math.sin(i * 12.9898) * 43758.5453) % 1) * 0.04;
      pts.push([Math.cos(th) * r * jitter, y * jitter, Math.sin(th) * r * jitter]);
    }

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let w = 0, h = 0, dpr = 1, raf = 0, visible = true;
    const t0 = performance.now();

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const io = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      if (visible && !raf) raf = requestAnimationFrame(draw);
    });
    io.observe(canvas);

    function draw(now: number) {
      raf = 0;
      if (!ctx) return;
      const t = reduce ? 0 : (now - t0) / 1000;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const R = Math.min(w, h) * 0.46;
      const cx = w / 2, cy = h / 2;
      const a = t * 0.12, tilt = -0.32;
      const ca = Math.cos(a), sa = Math.sin(a), ct = Math.cos(tilt), st = Math.sin(tilt);
      const scan = Math.sin(t * 0.55) * 0.92;
      for (const [x0, y0, z0] of pts) {
        const x1 = x0 * ca + z0 * sa;
        const z1 = -x0 * sa + z0 * ca;
        const y2 = y0 * ct - z1 * st;
        const z2 = y0 * st + z1 * ct;
        const p = 2.6 / (2.6 + z2);
        const sx = cx + x1 * R * p, sy = cy + y2 * R * p;
        const depth = (1 - z2) / 2;
        if (Math.abs(y0 - scan) < 0.05 && z2 < 0.2) {
          ctx.fillStyle = `rgba(250,45,72,${0.55 + depth * 0.45})`;
          ctx.fillRect(sx - 1.2, sy - 1.2, 2.4, 2.4);
        } else {
          ctx.fillStyle = `rgba(29,29,31,${0.14 + depth * 0.8})`;
          const s = 0.9 + depth * 1.6;
          ctx.fillRect(sx - s / 2, sy - s / 2, s, s);
        }
      }
      if (!reduce && visible) raf = requestAnimationFrame(draw);
    }
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    };
  }, [points]);

  return <canvas ref={ref} className={className} aria-hidden />;
}
