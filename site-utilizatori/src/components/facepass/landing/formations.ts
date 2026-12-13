/**
 * Point-cloud formations for the homepage's 3D story.
 *
 * Every formation has the same number of points, so the stage can morph point i of one shape
 * into point i of the next. Points are sorted bottom-up inside each shape, so a morph reads as
 * a rising wave instead of random noise. Pure and seeded: the same input gives the same cloud.
 */

export const FORMATION_NAMES = ['sphere', 'face', 'qr', 'coins', 'shield', 'ring'] as const;
export type FormationName = (typeof FORMATION_NAMES)[number];

export interface Formations {
  count: number;
  /** x, y, z per point (length = count * 3) for every formation. */
  positions: Record<FormationName, Float32Array>;
  /** Lime accent weight per point, 0..1 (length = count). */
  accents: Record<FormationName, Float32Array>;
  /** Morph delay per point, 0..1: bottom-up wave plus a little noise. */
  delay: Float32Array;
}

type Rng = () => number;
type Pt = [x: number, y: number, z: number, accent: number];
type P2 = [x: number, y: number];

const TAU = Math.PI * 2;
/** Share of the points used as background dust (identical in every formation). */
export const DUST_SHARE = 0.12;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Splits n into parts proportional to weights; the parts always add up to exactly n. */
export function split(n: number, weights: readonly number[]): number[] {
  const total = weights.reduce((s, w) => s + w, 0);
  const out = weights.map(w => Math.floor((n * w) / total));
  let rest = n - out.reduce((s, v) => s + v, 0);
  for (let i = 0; rest > 0; i = (i + 1) % out.length, rest--) out[i] = (out[i] ?? 0) + 1;
  return out;
}

const gauss = (x: number, y: number, cx: number, cy: number, sx: number, sy: number) =>
  Math.exp(-(((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2));

function rotX([x, y, z]: [number, number, number], a: number): [number, number, number] {
  const c = Math.cos(a), s = Math.sin(a);
  return [x, y * c - z * s, y * s + z * c];
}
function rotZ([x, y, z]: [number, number, number], a: number): [number, number, number] {
  const c = Math.cos(a), s = Math.sin(a);
  return [x * c - y * s, x * s + y * c, z];
}

/** Uniform random points along a polyline (by length). */
function alongPolyline(rng: Rng, line: readonly P2[], n: number, closed = false): P2[] {
  const pts = closed && line.length > 0 ? [...line, line[0] as P2] : [...line];
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as P2, b = pts[i] as P2;
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    lengths.push(total);
  }
  const out: P2[] = [];
  for (let k = 0; k < n; k++) {
    const d = rng() * total;
    let i = lengths.findIndex(l => l >= d);
    if (i < 0) i = lengths.length - 1;
    const a = pts[i] as P2, b = pts[i + 1] as P2;
    const start = i === 0 ? 0 : (lengths[i - 1] ?? 0);
    const seg = (lengths[i] ?? 0) - start || 1;
    const t = (d - start) / seg;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

const ellipse = (cx: number, cy: number, rx: number, ry: number, steps: number, lowerScale = 1): P2[] =>
  Array.from({ length: steps }, (_, i) => {
    const t = (i / steps) * TAU;
    const s = Math.sin(t);
    return [cx + Math.cos(t) * rx, cy + s * ry * (s < 0 ? lowerScale : 1)] as P2;
  });

/* ---------------------------------------------------------------- hero: identity orb */
function sphere(rng: Rng, n: number): Pt[] {
  const [body = 0, ring = 0] = split(n, [0.84, 0.16]);
  const out: Pt[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < body; i++) {
    const y = 1 - ((i + 0.5) / body) * 2;
    const r = Math.sqrt(1 - y * y);
    const th = golden * i;
    const R = 1.2 * (1 + (rng() - 0.5) * 0.035);
    out.push([Math.cos(th) * r * R, y * R, Math.sin(th) * r * R, 0]);
  }
  for (let i = 0; i < ring; i++) {
    const a = rng() * TAU;
    const R = 1.72 + (rng() - 0.5) * 0.16 * rng();
    const p = rotZ(rotX([Math.cos(a) * R, (rng() - 0.5) * 0.015, Math.sin(a) * R], 0.42), -0.2);
    out.push([p[0], p[1], p[2], rng() < 0.5 ? 1 : 0.35]);
  }
  return out;
}

/* ---------------------------------------------------------------- 01: face scan */
const faceHalfWidth = (y: number) => {
  if (y >= 0) return 0.8 * Math.sqrt(Math.max(0, 1 - (y / 1.18) ** 2));
  const t = Math.abs(y) / 1.12;
  return 0.8 * (1 - 0.42 * t ** 1.6) * Math.sqrt(Math.max(0, 1 - t ** 4));
};

export function faceDepth(x: number, y: number): number {
  const w = faceHalfWidth(y) + 0.02;
  const ax = Math.abs(x);
  let z = 0.6 * Math.sqrt(Math.max(0, 1 - (x / w) ** 2)) * (0.78 + 0.22 * Math.sqrt(Math.max(0, 1 - (y / 1.2) ** 2)));
  z += 0.26 * Math.exp(-((x / 0.07) ** 2)) * Math.exp(-(((y + 0.06) / 0.24) ** 2)); // nose bridge
  z += 0.1 * gauss(x, y, 0, -0.29, 0.09, 0.07); // nose tip
  z += 0.04 * gauss(ax, y, 0.1, -0.33, 0.05, 0.045); // nostril wings
  z -= 0.13 * gauss(ax, y, 0.29, 0.12, 0.13, 0.075); // eye sockets
  z += 0.05 * gauss(ax, y, 0.29, 0.12, 0.07, 0.035); // eyes
  z += 0.06 * gauss(ax, y, 0.28, 0.28, 0.2, 0.05); // brows
  z += 0.05 * gauss(ax, y, 0.45, -0.06, 0.12, 0.12); // cheekbones
  z += 0.07 * gauss(x, y, 0, -0.5, 0.2, 0.035); // upper lip
  z += 0.08 * gauss(x, y, 0, -0.6, 0.18, 0.04); // lower lip
  z -= 0.03 * gauss(x, y, 0, -0.555, 0.22, 0.012); // mouth line
  z += 0.07 * gauss(x, y, 0, -0.92, 0.2, 0.1); // chin
  return z - 0.32;
}

function faceContours(): { lines: P2[][]; loops: P2[][] } {
  const jawLeft: P2[] = [];
  for (let i = 0; i <= 24; i++) {
    const y = 0.22 - (i / 24) * 1.32;
    jawLeft.push([-faceHalfWidth(y) * 0.985, y]);
  }
  const jaw = [...jawLeft, ...[...jawLeft].reverse().map(([x, y]) => [-x, y] as P2)];
  const browL: P2[] = [[-0.47, 0.25], [-0.38, 0.3], [-0.28, 0.315], [-0.18, 0.3], [-0.12, 0.27]];
  const browR = browL.map(([x, y]) => [-x, y] as P2);
  const bridge: P2[] = [[0, 0.18], [0, -0.05], [0.02, -0.27]];
  const noseBase: P2[] = [[-0.13, -0.33], [-0.06, -0.37], [0, -0.36], [0.06, -0.37], [0.13, -0.33]];
  const mouthLine: P2[] = Array.from({ length: 9 }, (_, i) => {
    const x = -0.2 + (i / 8) * 0.4;
    return [x, -0.555 + 0.012 * Math.cos((Math.PI * x) / 0.2)] as P2;
  });
  return {
    lines: [jaw, browL, browR, bridge, noseBase, mouthLine],
    loops: [ellipse(-0.29, 0.12, 0.105, 0.04, 14, 0.7), ellipse(0.29, 0.12, 0.105, 0.04, 14, 0.7), ellipse(0, -0.555, 0.21, 0.075, 16, 1.1)],
  };
}

function face(rng: Rng, n: number): Pt[] {
  const [surface = 0, contour = 0, dots = 0] = split(n, [0.8, 0.14, 0.06]);
  const out: Pt[] = [];
  const LINES = 58;
  while (out.length < surface) {
    const li = Math.floor(rng() * LINES);
    const y = -1.08 + (li / (LINES - 1)) * 2.22 + (rng() - 0.5) * 0.004;
    const x = (rng() * 2 - 1) * 0.82;
    if (Math.abs(x) > faceHalfWidth(y)) continue;
    out.push([x, y, faceDepth(x, y), 0]);
  }
  const { lines, loops } = faceContours();
  const all = [...lines.map(l => ({ l, closed: false })), ...loops.map(l => ({ l, closed: true }))];
  const lengths = all.map(({ l, closed }) => {
    let s = 0;
    const pts = closed ? [...l, l[0] as P2] : l;
    for (let i = 1; i < pts.length; i++) s += Math.hypot((pts[i] as P2)[0] - (pts[i - 1] as P2)[0], (pts[i] as P2)[1] - (pts[i - 1] as P2)[1]);
    return s;
  });
  split(contour, lengths).forEach((count, i) => {
    const entry = all[i];
    if (!entry) return;
    for (const [x, y] of alongPolyline(rng, entry.l, count, entry.closed)) out.push([x, y, faceDepth(x, y) + 0.012, 1]);
  });
  const vertices = all.flatMap(({ l }) => l);
  for (let i = 0; i < dots; i++) {
    const v = vertices[Math.floor(rng() * vertices.length)] as P2;
    const x = v[0] + (rng() - 0.5) * 0.014, y = v[1] + (rng() - 0.5) * 0.014;
    out.push([x, y, faceDepth(x, y) + 0.02, 1]);
  }
  return out;
}

/* ---------------------------------------------------------------- 02: ticket QR */
export function qrMatrix(rng: Rng, size = 21): number[][] {
  // 0 = light, 1 = data module, 2 = finder / alignment / timing (accent)
  const m: number[][] = Array.from({ length: size }, () => Array.from({ length: size }, () => -1));
  const set = (r: number, c: number, v: number) => {
    const row = m[r];
    if (row && c >= 0 && c < size) row[c] = v;
  };
  const finder = (r0: number, c0: number) => {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      const d = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      set(r0 + r, c0 + c, d === 4 || d === 2 ? 0 : 2);
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);
  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0 ? 2 : 0);
    set(i, 6, i % 2 === 0 ? 2 : 0);
  }
  if (size >= 25) {
    const a = size - 7;
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(a + r, a + c, Math.max(Math.abs(r), Math.abs(c)) === 1 ? 0 : 2);
  }
  for (const row of m) for (let c = 0; c < size; c++) if (row[c] === -1) row[c] = rng() < 0.48 ? 1 : 0;
  return m;
}

function qr(rng: Rng, n: number): Pt[] {
  const SIZE = 21, S = 0.11, HALF = (SIZE - 1) / 2, PITCH = S * 0.3;
  const matrix = qrMatrix(rng, SIZE);
  const cells: { x: number; y: number; h: number; accent: number }[] = [];
  matrix.forEach((row, r) => row.forEach((v, c) => {
    if (v === 0) return;
    const wave = 0.5 + 0.5 * Math.sin(r * 0.55 + c * 0.35);
    cells.push({ x: (c - HALF) * S, y: (HALF - r) * S, h: v === 2 ? 0.22 : 0.05 + 0.12 * wave, accent: v === 2 ? 1 : 0 });
  }));
  const [modules = 0, frame = 0] = split(n, [0.93, 0.07]);
  const out: Pt[] = [];
  // Each dark module is a 3×3 bundle of pillars: crisp dot grid on top, light trails down the sides.
  for (let i = 0; i < modules; i++) {
    const cell = cells[i % cells.length];
    if (!cell) break;
    const col = Math.floor(rng() * 9);
    const x = cell.x + ((col % 3) - 1) * PITCH + (rng() - 0.5) * 0.004;
    const y = cell.y + (Math.floor(col / 3) - 1) * PITCH + (rng() - 0.5) * 0.004;
    const top = rng() < 0.45;
    out.push([x, y, -0.05 + (top ? cell.h : rng() * cell.h), top ? cell.accent : cell.accent * 0.5]);
  }
  const E = 1.36, R = 0.18;
  const frameLine: P2[] = [];
  const corner = (cx: number, cy: number, a0: number) => {
    for (let k = 0; k <= 6; k++) {
      const a = a0 + (k / 6) * (Math.PI / 2);
      frameLine.push([cx + Math.cos(a) * R, cy + Math.sin(a) * R]);
    }
  };
  corner(E - R, E - R, 0);
  corner(-E + R, E - R, Math.PI / 2);
  corner(-E + R, -E + R, Math.PI);
  corner(E - R, -E + R, Math.PI * 1.5);
  for (const [x, y] of alongPolyline(rng, frameLine, frame, true)) out.push([x, y, -0.05 + (rng() - 0.5) * 0.01, 0]);
  return out;
}

/* ---------------------------------------------------------------- 03: one balance (coins) */
function coin(rng: Rng, n: number, center: [number, number, number], tiltX: number, tiltZ: number): Pt[] {
  const R = 0.28, T = 0.05, out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const u = rng(), a = rng() * TAU;
    let p: [number, number, number];
    let accent = 0;
    if (u < 0.38) {
      const r = R * Math.sqrt(rng());
      p = [Math.cos(a) * r, T / 2, Math.sin(a) * r];
    } else if (u < 0.48) {
      const r = R * 0.74 + (rng() - 0.5) * 0.008;
      p = [Math.cos(a) * r, T / 2 + 0.002, Math.sin(a) * r];
      accent = 1;
    } else if (u < 0.56) {
      const r = R * Math.sqrt(rng());
      p = [Math.cos(a) * r, -T / 2, Math.sin(a) * r];
    } else {
      const reed = rng() < 0.6 ? Math.round((a / TAU) * 96) * (TAU / 96) : a;
      p = [Math.cos(reed) * R, (rng() - 0.5) * T, Math.sin(reed) * R];
    }
    const q = rotZ(rotX(p, tiltX), tiltZ);
    out.push([q[0] + center[0], q[1] + center[1], q[2] + center[2], accent]);
  }
  return out;
}

/** One big standing coin ("one balance") with a reeded rim and the FacePass mark embossed in lime. */
function bigCoin(rng: Rng, n: number): Pt[] {
  const R = 0.95, T = 0.14, out: Pt[] = [];
  const [front = 0, back = 0, rim = 0, edgeRing = 0, mark = 0, dot = 0] = split(n, [0.34, 0.12, 0.3, 0.09, 0.1, 0.05]);
  const disk = (count: number, z: number) => {
    for (let i = 0; i < count; i++) {
      const a = rng() * TAU, r = R * 0.97 * Math.sqrt(rng());
      out.push([Math.cos(a) * r, Math.sin(a) * r, z, 0]);
    }
  };
  const circle = (count: number, r: number, z: number, accent: number, spread = 0.006) => {
    for (let i = 0; i < count; i++) {
      const a = rng() * TAU, rr = r + (rng() - 0.5) * spread;
      out.push([Math.cos(a) * rr, Math.sin(a) * rr, z, accent]);
    }
  };
  disk(front, T / 2);
  disk(back, -T / 2);
  for (let i = 0; i < rim; i++) {
    const a = rng() * TAU;
    const reed = rng() < 0.65 ? Math.round((a / TAU) * 120) * (TAU / 120) : a;
    out.push([Math.cos(reed) * R, Math.sin(reed) * R, (rng() - 0.5) * T, 0]);
  }
  circle(edgeRing, R * 0.86, T / 2 + 0.01, 1);
  circle(mark, 0.42, T / 2 + 0.035, 1, 0.05); // the FacePass ring…
  for (let i = 0; i < dot; i++) {
    const a = rng() * TAU, r = 0.15 * Math.sqrt(rng());
    out.push([Math.cos(a) * r, Math.sin(a) * r, T / 2 + 0.04, 1]); // …and its dot
  }
  return out;
}

function coins(rng: Rng, n: number): Pt[] {
  const [main = 0, a = 0, b = 0] = split(n, [0.8, 0.1, 0.1]);
  return [
    ...bigCoin(rng, main),
    ...coin(rng, a, [-1.0, -0.78, 0.35], 1.1, 0.5),
    ...coin(rng, b, [1.0, 0.82, -0.3], 0.7, -0.6),
  ];
}

/* ---------------------------------------------------------------- 04: control (shield) */
const shieldHalfWidth = (y: number) => {
  if (y >= 0.1) return 0.9;
  const t = Math.min(1, (0.1 - y) / 1.25);
  return 0.9 * Math.pow(1 - t, 0.85) * (1 + 0.6 * t);
};
const shieldTop = (x: number) => 0.86 + 0.1 * (1 - (x / 0.9) ** 2);
const shieldZ = (x: number, y: number) => {
  const w = Math.max(shieldHalfWidth(y), 0.01);
  const t = Math.max(0, Math.min(1, (0.1 - y) / 1.25));
  return 0.26 * Math.sqrt(Math.max(0, 1 - (x / w) ** 2)) * (1 - 0.35 * t) - 0.08;
};

function shieldOutline(scale: number, oy: number): P2[] {
  const left: P2[] = [];
  for (let i = 0; i <= 20; i++) {
    const y = shieldTop(-0.9) - (i / 20) * (shieldTop(-0.9) + 1.15);
    left.push([-shieldHalfWidth(y), y]);
  }
  const right = [...left].reverse().map(([x, y]) => [-x, y] as P2);
  const top: P2[] = [];
  for (let i = 1; i < 20; i++) {
    const x = 0.9 - (i / 20) * 1.8;
    top.push([x, shieldTop(x)]);
  }
  return [...left, ...right, ...top].map(([x, y]) => [x * scale, (y - oy) * scale + oy] as P2);
}

function shield(rng: Rng, n: number): Pt[] {
  const [outer = 0, inner = 0, fill = 0, check = 0] = split(n, [0.32, 0.14, 0.3, 0.24]);
  const out: Pt[] = [];
  for (const [x, y] of alongPolyline(rng, shieldOutline(1, -0.05), outer, true)) out.push([x, y, -0.12 + rng() * 0.12, 0]);
  for (const [x, y] of alongPolyline(rng, shieldOutline(0.84, -0.05), inner, true)) out.push([x, y, shieldZ(x, y) + 0.01, 0]);
  while (out.length < outer + inner + fill) {
    const x = (rng() * 2 - 1) * 0.9, y = -1.15 + rng() * 2.11;
    if (y > shieldTop(x) || Math.abs(x) > shieldHalfWidth(y)) continue;
    out.push([x, y, shieldZ(x, y), 0]);
  }
  const mark: P2[] = [[-0.36, -0.08], [-0.1, -0.36], [0.4, 0.28]];
  for (const [x, y] of alongPolyline(rng, mark, check)) {
    const ox = (rng() - 0.5) * 0.07, oy = (rng() - 0.5) * 0.07;
    out.push([x + ox, y + oy, shieldZ(x, y) + 0.1 + rng() * 0.05, 1]);
  }
  return out;
}

/* ---------------------------------------------------------------- final: the FacePass mark */
function ring(rng: Rng, n: number): Pt[] {
  const [torus = 0, core = 0, halo = 0] = split(n, [0.62, 0.24, 0.14]);
  const out: Pt[] = [];
  for (let i = 0; i < torus; i++) {
    const a = rng() * TAU, b = rng() * TAU, R = 1.15, r = 0.12;
    out.push([(R + r * Math.cos(b)) * Math.cos(a), (R + r * Math.cos(b)) * Math.sin(a), r * Math.sin(b), 0]);
  }
  for (let i = 0; i < core; i++) {
    const y = rng() * 2 - 1, a = rng() * TAU, rr = Math.sqrt(1 - y * y), R = 0.36 * (0.85 + 0.15 * rng());
    out.push([Math.cos(a) * rr * R, y * R, Math.sin(a) * rr * R, 1]);
  }
  for (let i = 0; i < halo; i++) {
    const a = rng() * TAU, R = 1.6 + (rng() - 0.5) * 0.1;
    const p = rotX([Math.cos(a) * R, Math.sin(a) * R, (rng() - 0.5) * 0.02], 0.25);
    out.push([p[0], p[1], p[2], 0]);
  }
  return out;
}

/* ---------------------------------------------------------------- background dust */
function dust(rng: Rng, n: number): Pt[] {
  return Array.from({ length: n }, () => {
    const y = rng() * 2 - 1, a = rng() * TAU, rr = Math.sqrt(1 - y * y), R = 3 + rng() ** 0.7 * 6;
    return [Math.cos(a) * rr * R, y * R * 0.6, Math.sin(a) * rr * R, rng() < 0.08 ? 0.6 : 0] as Pt;
  });
}

const GENERATORS: Record<FormationName, (rng: Rng, n: number) => Pt[]> = { sphere, face, qr, coins, shield, ring };

export function buildFormations(count: number, seed = 7): Formations {
  const rng = mulberry32(seed);
  const dustCount = Math.round(count * DUST_SHARE);
  const shapeCount = count - dustCount;
  const background = dust(rng, dustCount);
  const positions = {} as Record<FormationName, Float32Array>;
  const accents = {} as Record<FormationName, Float32Array>;
  for (const name of FORMATION_NAMES) {
    const pts = [...background, ...GENERATORS[name](rng, shapeCount).sort((a, b) => a[1] - b[1])];
    const pos = new Float32Array(count * 3);
    const acc = new Float32Array(count);
    pts.forEach(([x, y, z, a], i) => {
      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z;
      acc[i] = a;
    });
    positions[name] = pos;
    accents[name] = acc;
  }
  const delay = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    delay[i] = i < dustCount ? rng() : 0.55 * ((i - dustCount) / Math.max(1, shapeCount - 1)) + 0.45 * rng();
  }
  return { count, positions, accents, delay };
}

/** Packs three accent channels into one vec3 attribute. */
export function interleave3(a: Float32Array, b: Float32Array, c: Float32Array): Float32Array {
  const out = new Float32Array(a.length * 3);
  for (let i = 0; i < a.length; i++) {
    out[i * 3] = a[i] ?? 0;
    out[i * 3 + 1] = b[i] ?? 0;
    out[i * 3 + 2] = c[i] ?? 0;
  }
  return out;
}
