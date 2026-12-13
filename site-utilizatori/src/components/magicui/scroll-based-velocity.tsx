/**
 * Scroll-based velocity marquee: rows drift sideways and speed up (or reverse) with the scroll.
 * Adapted from Magic UI (MIT License, https://magicui.design, github.com/magicuidesign/magicui)
 * for this project's strict TypeScript settings. Pauses off-screen, in hidden tabs and keeps a
 * constant slow drift when the visitor prefers reduced motion.
 */
import { createContext, useContext, useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { motion, useAnimationFrame, useMotionValue, useScroll, useSpring, useTransform, useVelocity, type MotionValue } from 'motion/react';
import { cn } from '@/lib/utils';

interface ScrollVelocityRowProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  baseVelocity?: number;
  direction?: 1 | -1;
  scrollReactivity?: boolean;
}

const wrap = (min: number, max: number, v: number) => {
  const range = max - min;
  return ((((v - min) % range) + range) % range) + min;
};

const ScrollVelocityContext = createContext<MotionValue<number> | null>(null);

function useVelocityFactor() {
  const { scrollY } = useScroll();
  const velocity = useVelocity(scrollY);
  const smooth = useSpring(velocity, { damping: 50, stiffness: 400 });
  return useTransform(smooth, v => (v < 0 ? -1 : 1) * Math.min(5, (Math.abs(v) / 1000) * 5));
}

export function ScrollVelocityContainer({ children, className, ...props }: HTMLAttributes<HTMLDivElement>) {
  const factor = useVelocityFactor();
  return (
    <ScrollVelocityContext.Provider value={factor}>
      <div className={cn('relative w-full', className)} {...props}>{children}</div>
    </ScrollVelocityContext.Provider>
  );
}

export function ScrollVelocityRow(props: ScrollVelocityRowProps) {
  const shared = useContext(ScrollVelocityContext);
  return shared ? <ScrollVelocityRowImpl {...props} velocityFactor={shared} /> : <ScrollVelocityRowLocal {...props} />;
}

function ScrollVelocityRowLocal(props: ScrollVelocityRowProps) {
  const factor = useVelocityFactor();
  return <ScrollVelocityRowImpl {...props} velocityFactor={factor} />;
}

function ScrollVelocityRowImpl({
  children,
  baseVelocity = 5,
  direction = 1,
  className,
  velocityFactor,
  scrollReactivity = true,
  ...props
}: ScrollVelocityRowProps & { velocityFactor: MotionValue<number> }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const blockRef = useRef<HTMLDivElement>(null);
  const [copies, setCopies] = useState(1);
  const baseX = useMotionValue(0);
  const unitWidth = useMotionValue(0);
  const baseDirection = direction >= 0 ? 1 : -1;
  const currentDirection = useRef<number>(baseDirection);
  const inViewRef = useRef(true);
  const pageVisibleRef = useRef(true);
  const reducedRef = useRef(false);

  useEffect(() => {
    const container = containerRef.current;
    const block = blockRef.current;
    if (!container || !block) return;
    const update = () => {
      const cw = container.offsetWidth || 0;
      const bw = block.scrollWidth || 0;
      unitWidth.set(bw);
      const next = bw > 0 ? Math.max(3, Math.ceil(cw / bw) + 2) : 1;
      setCopies(prev => (prev === next ? prev : next));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(container);
    ro.observe(block);
    const io = new IntersectionObserver(([entry]) => {
      inViewRef.current = entry?.isIntersecting ?? true;
    });
    io.observe(container);
    const onVisibility = () => {
      pageVisibleRef.current = document.visibilityState === 'visible';
    };
    document.addEventListener('visibilitychange', onVisibility);
    onVisibility();
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => {
      reducedRef.current = mq.matches;
    };
    mq.addEventListener('change', onMotion);
    onMotion();
    return () => {
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      mq.removeEventListener('change', onMotion);
    };
  }, [children, unitWidth]);

  const x = useTransform([baseX, unitWidth], ([v, bw]) => `${-wrap(0, Number(bw) || 1, Number(v) || 0)}px`);

  useAnimationFrame((_, delta) => {
    if (!inViewRef.current || !pageVisibleRef.current) return;
    const bw = unitWidth.get() || 0;
    if (bw <= 0) return;
    const vf = scrollReactivity && !reducedRef.current ? velocityFactor.get() : 0;
    const abs = Math.min(5, Math.abs(vf));
    if (abs > 0.1) currentDirection.current = baseDirection * (vf >= 0 ? 1 : -1);
    const speed = reducedRef.current ? 0.35 : 1 + abs;
    baseX.set(baseX.get() + currentDirection.current * ((bw * baseVelocity) / 100) * speed * (delta / 1000));
  });

  return (
    <div ref={containerRef} className={cn('w-full overflow-hidden whitespace-nowrap', className)} {...props}>
      <motion.div className="inline-flex transform-gpu items-center will-change-transform select-none" style={{ x }}>
        {Array.from({ length: copies }).map((_, i) => (
          <div key={i} ref={i === 0 ? blockRef : null} aria-hidden={i !== 0} className="inline-flex shrink-0 items-center">
            {children}
          </div>
        ))}
      </motion.div>
    </div>
  );
}
