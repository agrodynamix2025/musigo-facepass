/**
 * Scroll → story mapping for the homepage: which formation is on screen and where the camera sits.
 * Pure functions, so the choreography can be unit-tested without WebGL.
 */

/** Chapters in page order. The index is also the formation index in the 3D stage. */
export const CHAPTERS = [
  { id: 'start', label: 'Start' },
  { id: 'fata', label: 'Față' },
  { id: 'bilet', label: 'Bilet' },
  { id: 'plati', label: 'Plăți' },
  { id: 'control', label: 'Control' },
  { id: 'final', label: 'Începe' },
] as const;

export const LAST_CHAPTER = CHAPTERS.length - 1;

/** Camera viewpoint around the formation (orbit) plus a screen-space shift of the formation. */
export interface View {
  /** Orbit angle around the vertical axis (radians). */
  az: number;
  /** Orbit elevation (radians). */
  el: number;
  /** Distance from the formation. */
  dist: number;
  /** Horizontal screen shift of the formation, as a share of the width (+ = right). */
  sx: number;
  /** Vertical screen shift of the formation, as a share of the height (+ = up). */
  sy: number;
}

const view = (az: number, el: number, dist: number, sx: number, sy: number): View => ({ az, el, dist, sx, sy });

/** Wide screens: text on one side, the formation on the other, each chapter from its own angle. */
export const WIDE_VIEWS: readonly View[] = [
  view(0, 0.12, 5.4, 0, 0.04), // orb, straight on, behind the title
  view(-0.55, 0.05, 4.5, 0.22, 0), // face, three-quarter view, on the right
  view(0.5, 0.42, 5.9, -0.22, 0), // QR from above, on the left
  view(0.35, 0.1, 5.0, 0.22, 0.02), // the balance coin, on the right
  view(-0.4, 0.14, 4.4, -0.22, 0), // shield, on the left
  view(0, 0.02, 7.4, 0, 0.16), // the FacePass mark, above the final call to action
];

/** Narrow screens: the formation stays centred in the upper part, text below it. */
export const NARROW_VIEWS: readonly View[] = [
  view(0, 0.12, 4.6, 0, 0.04),
  view(-0.45, 0.05, 5.0, 0, 0.17),
  view(0.35, 0.4, 6.4, 0, 0.17),
  view(0.35, 0.1, 5.4, 0, 0.17),
  view(-0.3, 0.12, 5.0, 0, 0.17),
  view(0, 0.02, 6.4, 0, 0.17),
];

/** After the last chapter (cards, footer) the stage steps back and dims so text stays readable. */
export const TAIL = { dist: 0.35, sy: 0.12, dim: 0.6 } as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const smoothstep = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/**
 * Continuous chapter position (0 … chapters − 1) for a viewport centre `y` (document pixels).
 * `centers` are the chapter sections' centres. Around each centre the position holds still
 * (`hold` share of the gap on both sides), so a formation stays complete while its text is read.
 */
export function progressAt(centers: readonly number[], y: number, hold = 0.18): number {
  const last = centers.length - 1;
  if (last < 0) return 0;
  const first = centers[0] ?? 0;
  if (y <= first) return 0;
  if (y >= (centers[last] ?? 0)) return last;
  for (let k = 0; k < last; k++) {
    const a = centers[k] ?? 0, b = centers[k + 1] ?? 0;
    if (y >= a && y < b) {
      if (b <= a) return k + 1;
      const f = (y - a) / (b - a);
      return k + clamp((f - hold) / (1 - 2 * hold), 0, 1);
    }
  }
  return last;
}

/** Camera viewpoint for a continuous chapter position, eased between keyframes. */
export function viewAt(views: readonly View[], p: number): View {
  const last = views.length - 1;
  const pos = clamp(p, 0, last);
  const k = Math.min(Math.floor(pos), Math.max(0, last - 1));
  const a = views[k] ?? views[0] ?? view(0, 0, 5, 0, 0);
  const b = views[Math.min(k + 1, last)] ?? a;
  const t = smoothstep(pos - k);
  const mix = (x: number, y: number) => x * (1 - t) + y * t; // exact at both ends
  return { az: mix(a.az, b.az), el: mix(a.el, b.el), dist: mix(a.dist, b.dist), sx: mix(a.sx, b.sx), sy: mix(a.sy, b.sy) };
}
