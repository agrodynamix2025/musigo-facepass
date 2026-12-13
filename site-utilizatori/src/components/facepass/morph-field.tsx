/**
 * Fundal 3D „Apple × muzică”: un câmp de particule care se transformă pe rând între forme
 * (sferă de identificare → vinil → unde sonore → egalizator → spirală → nod), pulsează pe un „beat”
 * și urmărește ușor mouse-ul / degetul. three.js se încarcă abia în browser (import dinamic).
 * Se oprește când tabul e ascuns; la „reduce motion” rămâne o imagine statică.
 */
import { useEffect, useRef } from 'react';

type Shape = (n: number) => Float32Array;

const TAU = Math.PI * 2;
const rand = (seed: number) => { const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

const sphere: Shape = n => {
  const a = new Float32Array(n * 3);
  const g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2, r = Math.sqrt(1 - y * y), t = g * i;
    a.set([Math.cos(t) * r * 1.7, y * 1.7, Math.sin(t) * r * 1.7], i * 3);
  }
  return a;
};
const vinyl: Shape = n => {
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const ring = Math.floor(rand(i) * 34), r = 0.35 + ring * 0.055 + rand(i + 9) * 0.01, t = rand(i + 3) * TAU;
    a.set([Math.cos(t) * r, (rand(i + 7) - 0.5) * 0.03, Math.sin(t) * r], i * 3);
  }
  return a;
};
const waves: Shape = n => {
  const a = new Float32Array(n * 3);
  const cols = Math.ceil(Math.sqrt(n * 1.6)), rows = Math.ceil(n / cols);
  for (let i = 0; i < n; i++) {
    const x = ((i % cols) / cols - 0.5) * 5, z = (Math.floor(i / cols) / rows - 0.5) * 3;
    a.set([x, Math.sin(x * 1.6) * 0.35 + Math.cos(z * 2.1 + x) * 0.2 - 0.2, z], i * 3);
  }
  return a;
};
const equalizer: Shape = n => {
  const a = new Float32Array(n * 3);
  const bars = 28;
  for (let i = 0; i < n; i++) {
    const b = i % bars, h = 0.4 + rand(b * 3.1) * 2.4, w = rand(i + 1);
    a.set([(b / (bars - 1) - 0.5) * 4.6 + (rand(i + 5) - 0.5) * 0.09, -1.3 + w * h, (rand(i + 2) - 0.5) * 0.12], i * 3);
  }
  return a;
};
const helix: Shape = n => {
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const t = (i / n) * TAU * 4, strand = i % 2 ? Math.PI : 0, rung = rand(i) < 0.18;
    const r = rung ? 0.9 * (rand(i + 4) * 2 - 1) : 0.9;
    a.set([Math.cos(t + strand) * r, (i / n - 0.5) * 4.2, Math.sin(t + strand) * r], i * 3);
  }
  return a;
};
const knot: Shape = n => {
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const t = (i / n) * TAU, p = 2, q = 3, r = 0.55 * (2 + Math.cos(q * t));
    const j = 0.12, jx = (rand(i) - 0.5) * j, jy = (rand(i + 1) - 0.5) * j, jz = (rand(i + 2) - 0.5) * j;
    a.set([r * Math.cos(p * t) + jx, 0.55 * Math.sin(q * t) * 1.4 + jy, r * Math.sin(p * t) + jz], i * 3);
  }
  return a;
};
const SHAPES: Shape[] = [sphere, vinyl, waves, equalizer, helix, knot];
const shapeAt = (i: number, n: number) => (SHAPES[i % SHAPES.length] ?? sphere)(n);

const VERT = /* glsl */ `
attribute vec3 aFrom;
attribute vec3 aTo;
attribute float aSeed;
uniform float uMix;
uniform float uTime;
uniform float uBeat;
uniform float uSize;
uniform float uPixelRatio;
uniform vec2 uPointer;
varying float vSeed;
varying float vDepth;
varying float vGlow;
void main() {
  float m = smoothstep(0.0, 1.0, clamp(uMix * 1.25 - aSeed * 0.25, 0.0, 1.0));
  vec3 p = mix(aFrom, aTo, m);
  // în tranziție particulele „zboară” puțin în afară, ca o explozie de sunet
  p += normalize(p + 0.0001) * sin(m * 3.14159) * (0.25 + aSeed * 0.5);
  // respirație + puls pe beat + undă care trece prin formă
  float wave = sin(p.x * 2.2 + uTime * 1.6) * 0.05 + cos(p.z * 2.6 - uTime * 1.2) * 0.05;
  p += normalize(p + 0.0001) * (uBeat * 0.09 * (0.5 + aSeed) + wave);
  // parallax spre pointer
  p.xy += uPointer * 0.25 * (0.4 + aSeed);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vDepth = clamp((-mv.z - 3.0) / 6.0, 0.0, 1.0);
  vSeed = aSeed;
  vGlow = uBeat * step(0.82, aSeed);
  gl_PointSize = uSize * (0.6 + aSeed * 0.9) * (1.0 + vGlow * 0.8) * uPixelRatio / -mv.z;
}`;

const FRAG = /* glsl */ `
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
uniform vec3 uInk;
uniform float uOpacity;
uniform float uTime;
varying float vSeed;
varying float vDepth;
varying float vGlow;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float a = 1.0 - smoothstep(0.15, 0.5, d);
  // paleta Apple: roz, roșu, portocaliu, galben, verde, turcoaz, indigo, mov — curge încet în timp
  float h = fract(vSeed * 1.7 + uTime * 0.035) * 7.0;
  vec3 P0 = vec3(1.0, 0.176, 0.333), P1 = uC1, P2 = uC2, P3 = vec3(1.0, 0.839, 0.039),
       P4 = vec3(0.188, 0.82, 0.345), P5 = vec3(0.392, 0.824, 1.0), P6 = vec3(0.369, 0.361, 0.902), P7 = uC3;
  vec3 grad = h < 1.0 ? mix(P0, P1, h) : h < 2.0 ? mix(P1, P2, h - 1.0) : h < 3.0 ? mix(P2, P3, h - 2.0) :
              h < 4.0 ? mix(P3, P4, h - 3.0) : h < 5.0 ? mix(P4, P5, h - 4.0) : h < 6.0 ? mix(P5, P6, h - 5.0) : mix(P6, P7, h - 6.0);
  vec3 col = mix(grad, uInk, step(vSeed, 0.16) * 0.8);   // câteva puncte „cerneală” pentru contrast
  col = mix(col, vec3(1.0), vGlow * 0.35);
  gl_FragColor = vec4(col, a * uOpacity * (1.0 - vDepth * 0.65));
}`;

export type MorphFieldProps = {
  className?: string;
  /** Câte particule (se reduce automat pe telefon). */
  count?: number;
  /** Opacitatea câmpului (0–1). */
  opacity?: number;
  /** Cât de mare e forma pe ecran: >1 = mai aproape. */
  zoom?: number;
};

export function MorphField({ className, count = 7000, opacity = 0.85, zoom = 1 }: MorphFieldProps) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let disposed = false;
    let cleanup = () => {};
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const small = window.innerWidth < 700;
    const n = Math.round(count * (small ? 0.5 : 1));

    void import('three').then(THREE => {
      if (disposed) return;
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'low-power' });
      } catch { return; }            // fără WebGL: rămâne fundalul CSS
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      renderer.setPixelRatio(dpr);
      renderer.setClearColor(0x000000, 0);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 50);
      camera.position.set(0, 0.2, 6.2 / zoom);

      const geo = new THREE.BufferGeometry();
      let idx = 0;
      const from = shapeAt(0, n), to = shapeAt(1, n);
      const seeds = new Float32Array(n);
      for (let i = 0; i < n; i++) seeds[i] = rand(i * 1.37 + 0.5);
      geo.setAttribute('position', new THREE.BufferAttribute(from.slice(), 3));
      const fromAttr = new THREE.BufferAttribute(from, 3);
      const toAttr = new THREE.BufferAttribute(to, 3);
      geo.setAttribute('aFrom', fromAttr);
      geo.setAttribute('aTo', toAttr);
      geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
      const c = (h: string) => new THREE.Color(h);
      const u = {
        uMix: { value: 0 }, uTime: { value: 0 }, uBeat: { value: 0 }, uSize: { value: small ? 22 : 26 },
        uPixelRatio: { value: dpr }, uPointer: { value: new THREE.Vector2() }, uOpacity: { value: opacity },
        uC1: { value: c('#fa2d48') }, uC2: { value: c('#ff9f0a') }, uC3: { value: c('#bf5af2') }, uInk: { value: c('#1d1d1f') },
      };
      const mat = new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
        uniforms: u,
      });
      const points = new THREE.Points(geo, mat);
      points.rotation.x = 0.18;
      scene.add(points);

      const resize = () => {
        const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      resize();
      window.addEventListener('resize', resize);

      const target = new THREE.Vector2();
      const onMove = (e: PointerEvent) => target.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
      window.addEventListener('pointermove', onMove, { passive: true });

      const HOLD = 4.5, MORPH = 2.6;      // secunde: cât stă o formă, cât durează trecerea
      let phase = 0, last = performance.now(), raf = 0, running = true;
      const nextShape = () => {
        idx = (idx + 1) % SHAPES.length;
        from.set(to);
        to.set(shapeAt(idx + 1, n));
        fromAttr.needsUpdate = true;
        toAttr.needsUpdate = true;
      };
      const frame = (now: number) => {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        u.uTime.value += dt;
        const t = u.uTime.value;
        // „beat” la ~118 BPM: atac scurt, coborâre lentă
        const beat = (t * 118 / 60) % 1;
        u.uBeat.value = Math.exp(-beat * 6);
        phase += dt;
        if (phase > HOLD + MORPH) { phase = 0; nextShape(); }
        u.uMix.value = Math.max(0, (phase - HOLD) / MORPH);
        u.uPointer.value.lerp(target, 0.04);
        points.rotation.y += dt * 0.12;
        points.rotation.z = Math.sin(t * 0.2) * 0.08;
        renderer.render(scene, camera);
        if (running) raf = requestAnimationFrame(frame);
      };
      if (reduce) {
        renderer.render(scene, camera);
      } else {
        raf = requestAnimationFrame(frame);
      }
      const onVis = () => {
        if (reduce) return;
        if (document.hidden) { running = false; cancelAnimationFrame(raf); }
        else if (!running) { running = true; last = performance.now(); raf = requestAnimationFrame(frame); }
      };
      document.addEventListener('visibilitychange', onVis);

      cleanup = () => {
        running = false;
        cancelAnimationFrame(raf);
        window.removeEventListener('resize', resize);
        window.removeEventListener('pointermove', onMove);
        document.removeEventListener('visibilitychange', onVis);
        geo.dispose();
        mat.dispose();
        renderer.dispose();
      };
    });
    return () => { disposed = true; cleanup(); };
  }, [count, opacity, zoom]);

  return <canvas ref={ref} className={className} aria-hidden />;
}
