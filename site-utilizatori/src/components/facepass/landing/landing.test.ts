import { describe, expect, it } from 'vitest';
import { buildFormations, DUST_SHARE, FORMATION_NAMES, interleave3, mulberry32, qrMatrix, split } from './formations';
import { CHAPTERS, LAST_CHAPTER, NARROW_VIEWS, progressAt, viewAt, WIDE_VIEWS } from './story';

describe('formations', () => {
  const f = buildFormations(3000);

  it('gives every formation exactly `count` finite points', () => {
    for (const name of FORMATION_NAMES) {
      const pos = f.positions[name];
      expect(pos).toHaveLength(3000 * 3);
      expect(f.accents[name]).toHaveLength(3000);
      expect(pos.every(Number.isFinite)).toBe(true);
    }
  });

  it('keeps the shapes in frame (within ~2 units of the centre) and dust farther out', () => {
    const dust = Math.round(3000 * DUST_SHARE);
    for (const name of FORMATION_NAMES) {
      const pos = f.positions[name];
      for (let i = dust; i < 3000; i++) {
        const r = Math.hypot(pos[i * 3] ?? 0, pos[i * 3 + 1] ?? 0, pos[i * 3 + 2] ?? 0);
        expect(r).toBeLessThan(2.1);
      }
    }
    const sphere = f.positions.sphere;
    for (let i = 0; i < dust; i++) expect(Math.hypot(sphere[i * 3] ?? 0, (sphere[i * 3 + 1] ?? 0) / 0.6, sphere[i * 3 + 2] ?? 0)).toBeGreaterThan(2.9);
  });

  it('uses the same dust in every formation, so background specks never jump', () => {
    const dust = Math.round(3000 * DUST_SHARE) * 3;
    expect(Array.from(f.positions.face.slice(0, dust))).toEqual(Array.from(f.positions.sphere.slice(0, dust)));
  });

  it('accents and delays stay in 0..1 and the result is deterministic', () => {
    for (const name of FORMATION_NAMES) expect(f.accents[name].every(a => a >= 0 && a <= 1)).toBe(true);
    expect(f.delay.every(d => d >= 0 && d <= 1)).toBe(true);
    expect(Array.from(buildFormations(3000).positions.qr)).toEqual(Array.from(f.positions.qr));
  });

  it('highlights the face landmarks, the QR finder squares, the check mark and the core', () => {
    for (const name of ['face', 'qr', 'shield', 'ring'] as const) {
      const lime = f.accents[name].filter(a => a === 1).length;
      expect(lime).toBeGreaterThan(100);
      expect(lime).toBeLessThan(3000 * 0.5);
    }
  });

  it('split always adds up exactly', () => {
    for (const n of [0, 1, 7, 999, 15000]) expect(split(n, [0.8, 0.14, 0.06]).reduce((s, v) => s + v, 0)).toBe(n);
  });

  it('draws QR finder patterns in three corners and leaves the fourth to data', () => {
    const m = qrMatrix(mulberry32(1));
    expect(m).toHaveLength(21);
    expect(m[0]?.[0]).toBe(2);
    expect(m[0]?.[20]).toBe(2);
    expect(m[20]?.[0]).toBe(2);
    expect(qrMatrix(mulberry32(1), 25)[18]?.[18]).toBe(2); // version 2+ adds the alignment pattern
    expect(m[3]?.[3]).toBe(2); // finder centre
    expect(m[1]?.[1]).toBe(0); // finder inner light ring
    expect(m.flat().every(v => v === 0 || v === 1 || v === 2)).toBe(true);
  });

  it('interleaves accent channels', () => {
    expect(Array.from(interleave3(new Float32Array([1, 2]), new Float32Array([3, 4]), new Float32Array([5, 6])))).toEqual([1, 3, 5, 2, 4, 6]);
  });
});

describe('scroll story', () => {
  const centers = [400, 1400, 2400, 3400, 4400, 5400];

  it('holds each formation while its chapter is centred, then morphs to the next', () => {
    expect(progressAt(centers, 0)).toBe(0);
    expect(progressAt(centers, 400)).toBe(0);
    expect(progressAt(centers, 500)).toBe(0); // still inside the hold zone
    expect(progressAt(centers, 900)).toBeCloseTo(0.5);
    expect(progressAt(centers, 1300)).toBe(1);
    expect(progressAt(centers, 5400)).toBe(LAST_CHAPTER);
    expect(progressAt(centers, 99999)).toBe(LAST_CHAPTER);
  });

  it('is monotonic while scrolling down', () => {
    let prev = -1;
    for (let y = 0; y <= 6000; y += 37) {
      const p = progressAt(centers, y);
      expect(p).toBeGreaterThanOrEqual(prev);
      prev = p;
    }
  });

  it('copes with no sections or collapsed sections', () => {
    expect(progressAt([], 500)).toBe(0);
    expect(progressAt([400, 400, 900], 450)).toBe(1); // two sections share a centre: skip straight to the second
  });

  it('lands exactly on each keyframe viewpoint and eases between them', () => {
    WIDE_VIEWS.forEach((v, i) => expect(viewAt(WIDE_VIEWS, i)).toEqual(v));
    const mid = viewAt(WIDE_VIEWS, 0.5);
    expect(mid.sx).toBeCloseTo((WIDE_VIEWS[0]!.sx + WIDE_VIEWS[1]!.sx) / 2);
    expect(viewAt(WIDE_VIEWS, 0.1).az).toBeGreaterThan(WIDE_VIEWS[1]!.az);
    expect(viewAt(WIDE_VIEWS, -3)).toEqual(WIDE_VIEWS[0]);
    expect(viewAt(WIDE_VIEWS, 42)).toEqual(WIDE_VIEWS[LAST_CHAPTER]);
  });

  it('has one viewpoint per chapter, and narrow screens never shift sideways', () => {
    expect(WIDE_VIEWS).toHaveLength(CHAPTERS.length);
    expect(NARROW_VIEWS).toHaveLength(CHAPTERS.length);
    expect(NARROW_VIEWS.every(v => v.sx === 0)).toBe(true);
  });
});
