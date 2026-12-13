import { useEffect, useRef, useState } from 'react';
import { DotSphere } from '@/components/facepass/dot-sphere';
import { buildFormations, interleave3 } from './formations';
import { LAST_CHAPTER, NARROW_VIEWS, progressAt, TAIL, viewAt, WIDE_VIEWS, type View } from './story';

/**
 * Fixed full-screen WebGL stage behind the homepage. One point cloud morphs between six formations
 * (orb → face → QR → coins → shield → FacePass mark) as the visitor scrolls, and the camera glides
 * to a different viewpoint for every chapter.
 *
 * - three.js is loaded on demand in the browser only (SSR-safe, keeps the first load light).
 * - Reduced motion: no time animation, no swirl, the formation simply switches per chapter.
 * - Pauses while the tab is hidden; falls back to the 2D dot sphere if WebGL is unavailable.
 */
export function ParticleStage({ onChapter }: { onChapter?: (index: number) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onChapterRef = useRef(onChapter);
  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading');

  useEffect(() => {
    onChapterRef.current = onChapter;
  }, [onChapter]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    // `import.meta.env.SSR` is a build-time constant: the server bundle drops three.js entirely.
    const loadThree = import.meta.env.SSR ? Promise.reject(new Error('server')) : import('three');
    loadThree
      .then(THREE => {
        if (cancelled) return;
        try {
          stop = runStage(THREE, canvas, {
            onReady: () => setStatus('ready'),
            onChapter: i => onChapterRef.current?.(i),
          });
        } catch {
          setStatus('fallback');
        }
      })
      .catch(() => {
        if (!cancelled) setStatus('fallback');
      });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  return (
    <div className="lp-stage" aria-hidden>
      <canvas ref={canvasRef} className="lp-canvas" data-ready={status === 'ready'} />
      {status === 'fallback' && <DotSphere className="lp-fallback" />}
      <div className="lp-vignette" />
    </div>
  );
}

const VERTEX = /* glsl */ `
uniform float uTime;
uniform float uProgress;
uniform float uSize;
uniform float uPixelRatio;
uniform float uSwirl;
uniform float uScan;
uniform float uScanAmt;
uniform float uMotion;
attribute vec3 aFace;
attribute vec3 aQr;
attribute vec3 aCoins;
attribute vec3 aShield;
attribute vec3 aRing;
attribute vec3 aAccA;
attribute vec3 aAccB;
attribute float aDelay;
varying float vAccent;
varying float vAlpha;

vec3 rotY(vec3 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}

vec3 shapeAt(float k) {
  if (k < 0.5) return rotY(position, uTime * 0.14);
  if (k < 1.5) return aFace;
  if (k < 2.5) return aQr;
  if (k < 3.5) return rotY(aCoins, 0.3 + sin(uTime * 0.3) * 0.45);
  if (k < 4.5) return aShield;
  return rotY(aRing, sin(uTime * 0.45) * 0.4);
}

float accentAt(float k) {
  if (k < 0.5) return aAccA.x;
  if (k < 1.5) return aAccA.y;
  if (k < 2.5) return aAccA.z;
  if (k < 3.5) return aAccB.x;
  if (k < 4.5) return aAccB.y;
  return aAccB.z;
}

void main() {
  float k0 = floor(uProgress);
  float k1 = min(k0 + 1.0, ${LAST_CHAPTER}.0);
  float f = uProgress - k0;
  float t = clamp((f - aDelay * 0.45) / 0.55, 0.0, 1.0);
  t = t * t * (3.0 - 2.0 * t);
  vec3 p = mix(shapeAt(k0), shapeAt(k1), t);
  float travel = sin(3.14159265 * t);
  vec3 drift = vec3(
    sin(p.y * 2.3 + uTime * 0.7 + aDelay * 6.2831),
    sin(p.z * 2.1 - uTime * 0.6 + aDelay * 4.0),
    sin(p.x * 2.7 + uTime * 0.5 + aDelay * 2.0));
  p += drift * (travel * 0.32 + uSwirl * 0.05 + 0.008) * uMotion;
  float accent = mix(accentAt(k0), accentAt(k1), t);
  float scan = (1.0 - smoothstep(0.0, 0.04, abs(p.y - uScan))) * uScanAmt;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = -mv.z;
  float size = uSize * (0.55 + fract(aDelay * 91.7) * 0.9) * (1.0 + accent * 0.35 + scan * 0.9);
  gl_PointSize = clamp(size * uPixelRatio / depth, 1.0, 16.0 * uPixelRatio);
  vAccent = max(accent, scan);
  float twinkle = 1.0 - 0.2 * uMotion * (0.5 + 0.5 * sin(uTime * 1.7 + aDelay * 57.0));
  float far = 1.0 - smoothstep(3.0, 12.0, depth);
  float near = smoothstep(0.8, 2.4, depth); // specks passing right by the camera fade out
  vAlpha = (0.3 + 0.7 * far) * near * twinkle;
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uBase;
uniform vec3 uLime;
uniform float uOpacity;
varying float vAccent;
varying float vAlpha;

void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float a = 1.0 - smoothstep(0.08, 0.5, d);
  vec3 col = mix(uBase, uLime, clamp(vAccent, 0.0, 1.0));
  gl_FragColor = vec4(col, a * vAlpha * uOpacity);
}
`;

type Three = typeof import('three');

function runStage(THREE: Three, canvas: HTMLCanvasElement, cb: { onReady: () => void; onChapter: (index: number) => void }) {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = window.innerWidth < 768;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0xfbfbfd, 0);

  const formations = buildFormations(small ? 8000 : 15000);
  const { positions: P, accents: A } = formations;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(P.sphere, 3));
  geometry.setAttribute('aFace', new THREE.BufferAttribute(P.face, 3));
  geometry.setAttribute('aQr', new THREE.BufferAttribute(P.qr, 3));
  geometry.setAttribute('aCoins', new THREE.BufferAttribute(P.coins, 3));
  geometry.setAttribute('aShield', new THREE.BufferAttribute(P.shield, 3));
  geometry.setAttribute('aRing', new THREE.BufferAttribute(P.ring, 3));
  geometry.setAttribute('aAccA', new THREE.BufferAttribute(interleave3(A.sphere, A.face, A.qr), 3));
  geometry.setAttribute('aAccB', new THREE.BufferAttribute(interleave3(A.coins, A.shield, A.ring), 3));
  geometry.setAttribute('aDelay', new THREE.BufferAttribute(formations.delay, 1));

  const uniforms = {
    uTime: { value: 0 },
    uProgress: { value: 0 },
    uSize: { value: 9.5 },
    uPixelRatio: { value: 1 },
    uSwirl: { value: 0 },
    uScan: { value: 0 },
    uScanAmt: { value: 0 },
    uMotion: { value: reduce ? 0 : 1 },
    uOpacity: { value: 1 },
    // Raw sRGB values: the shader writes them straight to the canvas.
    uBase: { value: new THREE.Vector3(0.11, 0.11, 0.12) },
    uLime: { value: new THREE.Vector3(0.98, 0.176, 0.282) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.NormalBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false; // the shader moves the points, so the geometry bounds are meaningless
  const scene = new THREE.Scene();
  scene.add(points);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 80);

  let width = 1, height = 1, distMul = 1;
  let views: readonly View[] = WIDE_VIEWS;
  let centers: number[] = [];
  let dirty = true;

  const measure = () => {
    const vh = window.innerHeight;
    const narrow = views === NARROW_VIEWS;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - vh);
    centers = Array.from(document.querySelectorAll<HTMLElement>('[data-chapter]')).map(el => {
      // Narrow screens: the formation sits in the upper part, so a chapter is "on stage" when its
      // text starts just below the middle of the screen, not when the whole section is centred.
      const copy = narrow ? el.querySelector<HTMLElement>('[data-copy]') : null;
      const r = (copy ?? el).getBoundingClientRect();
      const c = copy ? r.top + window.scrollY - vh * 0.05 : r.top + window.scrollY + r.height / 2;
      return Math.min(Math.max(c, vh / 2), maxScroll + vh / 2);
    });
    dirty = true;
  };

  const resize = () => {
    width = canvas.clientWidth || window.innerWidth;
    height = canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 1.75);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    uniforms.uPixelRatio.value = dpr;
    camera.aspect = width / height;
    const aspect = width / height;
    distMul = aspect < 1 ? Math.min(2.8, Math.max(1, 1.15 / aspect)) : 1;
    views = width >= 1024 && aspect > 1.15 ? WIDE_VIEWS : NARROW_VIEWS;
    uniforms.uSize.value = 9.5 * distMul;
    measure();
  };

  const cur: View = { ...(viewAt(views, 0)) };
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  let p = 0, swirl = 0, time = 0, chapter = -1, tail = 0;
  let raf = 0, last = performance.now(), first = true;

  /** Target viewpoint: the chapter keyframes, stepped back and raised past the last chapter. */
  const viewFor = (progress: number, tailAmount: number): View => {
    const v = viewAt(views, progress);
    return { ...v, dist: v.dist * (1 + TAIL.dist * tailAmount), sy: v.sy + TAIL.sy * tailAmount };
  };

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    const vh = window.innerHeight;
    const yc = window.scrollY + vh / 2;
    const target = progressAt(centers, yc);
    const tailTarget = Math.min(1, Math.max(0, (yc - (centers[centers.length - 1] ?? Infinity)) / (vh * 0.6)));
    const index = Math.round(target);
    if (index !== chapter) {
      chapter = index;
      cb.onChapter(index);
    }

    if (reduce) {
      const tailStep = Math.round(tailTarget * 4) / 4;
      if (!dirty && index === p && tailStep === tail) return;
      p = index;
      tail = tailStep;
      Object.assign(cur, viewFor(p, tail));
      dirty = false;
    } else {
      time += dt;
      const prev = p;
      p += (target - p) * (1 - Math.exp(-dt * 5));
      const velocity = Math.abs(p - prev) / Math.max(dt, 1e-3);
      swirl += (Math.min(velocity, 3) - swirl) * (1 - Math.exp(-dt * 3));
      const k = 1 - Math.exp(-dt * 3.2);
      tail += (tailTarget - tail) * k;
      const want = viewFor(p, tail);
      cur.az += (want.az - cur.az) * k;
      cur.el += (want.el - cur.el) * k;
      cur.dist += (want.dist - cur.dist) * k;
      cur.sx += (want.sx - cur.sx) * k;
      cur.sy += (want.sy - cur.sy) * k;
      const kp = 1 - Math.exp(-dt * 2.5);
      pointer.x += (pointer.tx - pointer.x) * kp;
      pointer.y += (pointer.ty - pointer.y) * kp;
    }

    uniforms.uTime.value = time;
    uniforms.uProgress.value = Math.min(LAST_CHAPTER, Math.max(0, p));
    uniforms.uSwirl.value = swirl;
    uniforms.uOpacity.value = 1 - TAIL.dim * tail;
    uniforms.uScan.value = Math.sin(time * 0.55) * 1.25;
    uniforms.uScanAmt.value = reduce ? 0 : Math.max(0, 1 - Math.abs(p)) * 0.7 + Math.max(0, 1 - Math.abs(p - 1)) + Math.max(0, 1 - Math.abs(p - 2)) * 0.5;

    const az = cur.az + pointer.x * 0.1;
    const el = cur.el - pointer.y * 0.06;
    const d = cur.dist * distMul;
    camera.position.set(d * Math.cos(el) * Math.sin(az), d * Math.sin(el), d * Math.cos(el) * Math.cos(az));
    camera.lookAt(0, 0, 0);
    camera.setViewOffset(width, height, -cur.sx * width, cur.sy * height, width, height);
    renderer.render(scene, camera);
    if (first) {
      first = false;
      cb.onReady();
    }
  };

  const onPointer = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    pointer.tx = (e.clientX / window.innerWidth - 0.5) * 2;
    pointer.ty = (e.clientY / window.innerHeight - 0.5) * 2;
  };
  const onVisibility = () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else if (!raf) {
      last = performance.now();
      dirty = true;
      raf = requestAnimationFrame(frame);
    }
  };

  resize();
  const canvasObserver = new ResizeObserver(resize);
  canvasObserver.observe(canvas);
  const pageObserver = new ResizeObserver(measure); // fonts and images change section heights
  pageObserver.observe(document.body);
  window.addEventListener('resize', measure);
  window.addEventListener('pointermove', onPointer, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  raf = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(raf);
    canvasObserver.disconnect();
    pageObserver.disconnect();
    window.removeEventListener('resize', measure);
    window.removeEventListener('pointermove', onPointer);
    document.removeEventListener('visibilitychange', onVisibility);
    geometry.dispose();
    material.dispose();
    renderer.dispose();
  };
}
