import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ago, type Person, type Zone } from '@shared/api';
import { board, usePoll } from '../board';
import { Empty, Initials, Offline, Panel, Pill, Title } from '../ui';

// Harta festivalului (unități SVG). Fiecare persoană apare în zona unde a fost identificată ultima dată.
const AREAS: Record<Exclude<Zone, 'afara'>, { x: number; y: number; w: number; h: number; label: string; hue: string }> = {
  scena: { x: 300, y: 40, w: 400, h: 220, label: 'Scena principală', hue: '#d4ec5c' },
  bar: { x: 760, y: 300, w: 200, h: 170, label: 'Bar', hue: '#f4f4f1' },
  chiosc: { x: 60, y: 300, w: 200, h: 170, label: 'Chioșc', hue: '#9aa58a' },
  poarta: { x: 400, y: 520, w: 200, h: 110, label: 'Poarta A', hue: '#3fcf8e' },
};
const OUT = { x: 60, y: 680, w: 880, h: 60 };

function hash(n: number) { let x = n * 2654435761 % 4294967296; x ^= x >>> 13; return (x % 1000) / 1000; }

function spot(p: Person) {
  const a = p.zone && p.zone !== 'afara' ? AREAS[p.zone] : OUT;
  const pad = 26;
  return { x: a.x + pad + hash(p.pid) * (a.w - 2 * pad), y: a.y + pad + 14 + hash(p.pid + 7919) * (a.h - 2 * pad - 14) };
}

export default function FestivalMap() {
  const ppl = usePoll(() => board.people(), 2000);
  const [sel, setSel] = useState<number | null>(null);
  const shown = useMemo(() => (ppl.data ?? []).filter(p => p.zone), [ppl.data]);
  const inside = shown.filter(p => p.inside);
  const picked = shown.find(p => p.pid === sel);
  const byZone = (z: Zone) => shown.filter(p => p.zone === z);

  return (
    <>
      <Title kicker="Harta festivalului" sub="Poziția vine din ultimul punct atins: poarta (card, QR sau față), chioșcul sau barul. Cine n-a mai fost văzut de 10 minute e estimat la scenă. Fără GPS, fără urmărire.">Cine e unde</Title>
      {ppl.offline && !ppl.data ? <Offline /> : (
        <div className="map-wrap">
          <Panel className="map-panel">
            <svg viewBox="0 0 1000 760" className="map" role="img" aria-label={`Harta: ${inside.length} oameni înăuntru`}>
              <defs>
                <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="rgba(255,255,255,.04)" /></pattern>
                <radialGradient id="glow"><stop offset="0" stopColor="#fff" stopOpacity=".9" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
              </defs>
              <rect x="20" y="10" width="960" height="650" rx="36" fill="url(#grid)" stroke="rgba(255,255,255,.14)" strokeDasharray="6 8" />
              <path d="M500 520 C 500 420, 500 340, 500 260 M 260 385 C 380 385, 420 300, 470 262 M 760 385 C 640 385, 580 300, 530 262" stroke="rgba(255,255,255,.08)" strokeWidth="18" fill="none" strokeLinecap="round" />
              {(Object.keys(AREAS) as (keyof typeof AREAS)[]).map(z => {
                const a = AREAS[z];
                return (
                  <g key={z}>
                    <rect x={a.x} y={a.y} width={a.w} height={a.h} rx="22" fill={a.hue} fillOpacity=".1" stroke={a.hue} strokeOpacity=".5" />
                    <text x={a.x + 18} y={a.y + 30} className="map-label" fill={a.hue}>{a.label}</text>
                    <text x={a.x + a.w - 18} y={a.y + 30} textAnchor="end" className="map-count">{byZone(z).length}</text>
                    {z === 'scena' && <motion.rect x={a.x + 60} y={a.y + 50} width={a.w - 120} height="10" rx="5" fill={a.hue} animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 1.6, repeat: Infinity }} />}
                  </g>
                );
              })}
              <rect x={OUT.x} y={OUT.y} width={OUT.w} height={OUT.h} rx="18" fill="rgba(255,255,255,.03)" stroke="rgba(255,255,255,.1)" />
              <text x={OUT.x + 18} y={OUT.y + 24} className="map-label" fill="rgba(255,255,255,.5)">În afara festivalului · {byZone('afara').length}</text>
              {shown.map(p => {
                const s = spot(p);
                const hue = p.zone && p.zone !== 'afara' ? AREAS[p.zone].hue : '#8e8e93';
                return (
                  <g key={p.pid} className="map-dot" style={{ transform: `translate(${s.x}px, ${s.y}px)` }}
                    onMouseEnter={() => setSel(p.pid)} onClick={() => setSel(p.pid)}>
                    {p.inside && <motion.circle r="16" fill="url(#glow)" opacity=".25" animate={{ scale: [1, 1.6, 1] }} transition={{ duration: 2.4 + hash(p.pid), repeat: Infinity }} />}
                    <circle r={sel === p.pid ? 9 : 7} fill={hue} stroke="#0a0a0a" strokeWidth="2" opacity={p.inside ? 1 : 0.45} />
                    <motion.g animate={{ y: [0, -2, 0] }} transition={{ duration: 3 + hash(p.pid + 3) * 2, repeat: Infinity }}>
                      <text y="-14" textAnchor="middle" className="map-name">{p.name.split(' ')[0]}</text>
                    </motion.g>
                  </g>
                );
              })}
            </svg>
          </Panel>
          <div className="map-side">
            <Panel title={picked ? picked.name : 'Alege pe cineva'}>
              {!picked ? <Empty>Treci cu mouse-ul peste un punct de pe hartă.</Empty> : (
                <div className="who-card">
                  <Initials name={picked.name} tone={picked.inside ? 'ok' : ''} />
                  <p><b>{picked.zone_name}</b>{picked.zone_estimated ? ' (estimat)' : ''}</p>
                  <p className="muted">văzut {ago(picked.seen_ts)} · {picked.entries} intrări</p>
                  <div className="row">{picked.inside ? <Pill tone="ok">înăuntru</Pill> : <Pill>afară</Pill>}{picked.method && <Pill>{picked.method === 'qr' ? 'QR' : 'NFC'}</Pill>}{picked.blocked && <Pill tone="bad">blocat</Pill>}</div>
                </div>
              )}
            </Panel>
            <Panel title={`Înăuntru · ${inside.length}`}>
              {inside.length === 0 ? <Empty>Nimeni nu e înăuntru.</Empty> : (
                <ul className="people-mini">{inside.map(p => (
                  <li key={p.pid} onMouseEnter={() => setSel(p.pid)}><Initials name={p.name} tone="ok" /><b>{p.name}</b><span className="muted">{p.zone_name}</span></li>
                ))}</ul>
              )}
            </Panel>
          </div>
        </div>
      )}
    </>
  );
}
