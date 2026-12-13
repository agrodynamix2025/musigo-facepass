/**
 * BlurFade: content fades in from a blur while sliding a few pixels, once it scrolls into view.
 * Adapted from Magic UI (MIT License, https://magicui.design, github.com/magicuidesign/magicui)
 * for this project's strict TypeScript settings and reduced-motion support.
 */
import { useRef, type ReactNode } from 'react';
import { motion, useInView, type UseInViewOptions } from 'motion/react';

type Margin = UseInViewOptions['margin'];

interface BlurFadeProps {
  children: ReactNode;
  className?: string;
  duration?: number;
  delay?: number;
  offset?: number;
  direction?: 'up' | 'down' | 'left' | 'right';
  /** true: animate when scrolled into view; false: animate on mount. */
  inView?: boolean;
  inViewMargin?: Margin;
  blur?: string;
}

export function BlurFade({
  children,
  className,
  duration = 0.7,
  delay = 0,
  offset = 18,
  direction = 'up',
  inView = true,
  inViewMargin = '-60px',
  blur = '10px',
}: BlurFadeProps) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, margin: inViewMargin });
  const visible = !inView || seen;
  // Reduced motion: <MotionConfig reducedMotion="user"> skips the slide; only the fade remains.
  // (Not branching here keeps the server and client markup identical.)
  const distance = direction === 'right' || direction === 'down' ? -offset : offset;
  const filter = `blur(${blur})`;
  const hidden = direction === 'left' || direction === 'right' ? { opacity: 0, x: distance, filter } : { opacity: 0, y: distance, filter };
  const shown = { opacity: 1, x: 0, y: 0, filter: 'blur(0px)' };

  return (
    <motion.div
      ref={ref}
      className={className}
      initial={hidden}
      animate={visible ? shown : hidden}
      transition={{ delay: 0.04 + delay, duration, ease: [0.21, 0.6, 0.35, 1] }}
    >
      {children}
    </motion.div>
  );
}
