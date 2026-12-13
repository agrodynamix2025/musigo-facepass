import { useRef, type PointerEvent, type ReactNode } from 'react';
import { motion, useReducedMotion, useScroll, useSpring, useTransform, type MotionValue } from 'motion/react';
import { cn } from '@/lib/utils';
import { CHAPTERS } from './story';

/** Thin lime reading-progress bar along the top edge of the viewport. */
export function ScrollProgress() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 140, damping: 30, mass: 0.3 });
  return <motion.div className="lp-progress" style={{ scaleX }} aria-hidden />;
}

/** Leans gently toward the mouse pointer (call-to-action buttons). Off for touch and reduced motion. */
export function Magnetic({ children, className, strength = 0.28 }: { children: ReactNode; className?: string; strength?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const x = useSpring(0, { stiffness: 260, damping: 18, mass: 0.4 });
  const y = useSpring(0, { stiffness: 260, damping: 18, mass: 0.4 });
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (reduce || e.pointerType !== 'mouse' || !el) return;
    const r = el.getBoundingClientRect();
    x.set((e.clientX - (r.left + r.width / 2)) * strength);
    y.set((e.clientY - (r.top + r.height / 2)) * strength);
  };
  const reset = () => {
    x.set(0);
    y.set(0);
  };
  return (
    <motion.div ref={ref} className={cn('inline-block', className)} style={{ x, y }} onPointerMove={onMove} onPointerLeave={reset}>
      {children}
    </motion.div>
  );
}

/** Card that tilts in 3D toward the pointer, with a soft light following it. */
export function TiltCard({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const rotateX = useSpring(0, { stiffness: 200, damping: 20 });
  const rotateY = useSpring(0, { stiffness: 200, damping: 20 });
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (reduce || e.pointerType !== 'mouse' || !el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    rotateY.set((px - 0.5) * 10);
    rotateX.set((0.5 - py) * 8);
    el.style.setProperty('--mx', `${px * 100}%`);
    el.style.setProperty('--my', `${py * 100}%`);
  };
  const reset = () => {
    rotateX.set(0);
    rotateY.set(0);
  };
  return (
    <motion.div ref={ref} className={cn('lp-tilt', className)} style={{ rotateX, rotateY, transformPerspective: 900 }} onPointerMove={onMove} onPointerLeave={reset}>
      {children}
    </motion.div>
  );
}

/**
 * Paragraph whose words light up one after another while it scrolls through the viewport.
 * Words wrapped in *asterisks* are highlighted in lime. The full text is always in the DOM.
 */
export function WordReveal({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 0.85', 'end 0.45'] });
  const words = text.split(' ');
  // Reduced motion: CSS forces every word to full opacity (same markup on server and client).
  return (
    <p ref={ref} className={cn('lp-reveal', className)}>
      {words.map((raw, i) => {
        const m = /^\*(.+)\*([.,!?:;]*)$/.exec(raw);
        return (
          <Word key={i} progress={scrollYProgress} range={[i / words.length, (i + 1) / words.length]} accent={Boolean(m)}>
            {m ? `${m[1] ?? ''}${m[2] ?? ''}` : raw}
          </Word>
        );
      })}
    </p>
  );
}

function Word({ children, progress, range, accent }: { children: string; progress: MotionValue<number>; range: [number, number]; accent: boolean }) {
  const opacity = useTransform(progress, range, [0.16, 1]);
  return (
    <>
      <motion.span className={accent ? 'text-primary' : undefined} style={{ opacity }}>{children}</motion.span>{' '}
    </>
  );
}

/** Fixed chapter index on the right edge (wide screens): shows where you are, click to jump. */
export function ChapterRail({ active }: { active: number }) {
  return (
    <nav className="lp-rail" aria-label="Capitolele paginii">
      {CHAPTERS.map((c, i) => (
        <a key={c.id} href={`#${c.id}`} aria-current={i === active ? 'location' : undefined}>
          <span className="lp-rail-label">{c.label}</span>
          <i aria-hidden />
        </a>
      ))}
    </nav>
  );
}
