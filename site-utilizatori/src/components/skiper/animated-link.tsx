import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { cn } from '@/lib/utils';

/**
 * Animated text links: the underline sweeps in from the left on hover / keyboard focus and out to
 * the right, and a small arrow slides in. Built on Skiper UI "Skiper 40" (Link001), adapted to
 * TanStack Router and keyboard focus.
 *
 * Skiper 40 Animated Link — React. Author: @gurvinder-singh02 (https://gxuri.me), Skiper UI.
 * License & Usage (free version): free to use and modify in personal and commercial projects;
 * attribution to Skiper UI is required.
 */

const underline = cn(
  'group relative inline-flex items-center',
  "before:pointer-events-none before:absolute before:left-0 before:top-[1.45em] before:h-[0.06em] before:w-full before:bg-current before:content-['']",
  'before:origin-right before:scale-x-0 before:transition-transform before:duration-300 before:ease-[cubic-bezier(0.4,0,0.2,1)]',
  'hover:before:origin-left hover:before:scale-x-100 focus-visible:before:origin-left focus-visible:before:scale-x-100',
);

export function LinkArrow({ className, direction = 'up-right' }: { className?: string; direction?: 'up-right' | 'down' }) {
  return (
    <svg
      className={cn(
        'ml-[0.35em] size-[0.55em] translate-y-1 opacity-0 transition-all duration-300 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 motion-reduce:transition-none',
        direction === 'down' && 'rotate-[135deg]',
        className,
      )}
      fill="none"
      viewBox="0 0 10 10"
      aria-hidden="true"
    >
      <path d="M1.004 9.166 9.337.833m0 0v8.333m0-8.333H1.004" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

type InternalPath = '/' | '/incepe' | '/aplicatie' | '/intrare' | '/plata' | '/chiosc';

/** Router link to a page of the site. */
export function AnimatedLink({ to, children, className }: { to: InternalPath; children: ReactNode; className?: string }) {
  return (
    <Link to={to} className={cn(underline, className)}>
      {children}
      <LinkArrow />
    </Link>
  );
}

/** In-page anchor (e.g. "#fata"); smooth scrolling is handled by the page. */
export function AnimatedAnchor({ href, children, className, arrow = 'up-right' }: { href: `#${string}`; children: ReactNode; className?: string; arrow?: 'up-right' | 'down' }) {
  return (
    <a href={href} className={cn(underline, className)}>
      {children}
      <LinkArrow direction={arrow} />
    </a>
  );
}

/** Same underline sweep for text inside a larger clickable card (driven by the card's hover). */
export function CardUnderline({ children }: { children: ReactNode }) {
  return (
    <span
      className={cn(
        'relative inline-block',
        "before:pointer-events-none before:absolute before:left-0 before:top-[1.3em] before:h-px before:w-full before:bg-current before:content-['']",
        'before:origin-right before:scale-x-0 before:transition-transform before:duration-300 before:ease-[cubic-bezier(0.4,0,0.2,1)]',
        'group-hover:before:origin-left group-hover:before:scale-x-100 group-focus-visible:before:origin-left group-focus-visible:before:scale-x-100',
      )}
    >
      {children}
    </span>
  );
}
