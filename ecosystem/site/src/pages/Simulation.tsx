import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, CheckCircle2, CircleAlert, FlaskConical, Lightbulb, Pause, Play, Table2, Ticket } from 'lucide-react';
import { money } from '@shared/api';
import { board, usePoll } from '../board';
import { Panel, Title } from '../ui';

/* ------------------------------------------------------------------------------------------------
 * Simulare de festival la scară mare. Totul e calculat aici, în panou, dintr-un model simplu
 * (sosiri în formă de S, plecări după miezul nopții, public pe scene după program). Nimic nu e
 * scris în baza de date și nimic nu încarcă placa: placa dă doar datele reale (cei 3 oameni),
 * care se adună peste simulare și apar separat.
 * ---------------------------------------------------------------------------------------------- */

const START = 12;            // 12:00
const END = 26;              // 02:00 (a doua zi)
const SLOT = 0.25;           // 15 minute

type Status = 'liber' | 'aglomerat' | 'plin';
const STATUS: Record<Status, { color: string; Icon: typeof CheckCircle2 }> = {
  liber: { color: '#0aac23', Icon: CheckCircle2 },
  aglomerat: { color: '#fbb315', Icon: CircleAlert },
  plin: { color: '#dc3c3d', Icon: AlertTriangle },
};
const statusOf = (pct: number): Status => (pct >= 0.85 ? 'plin' : pct >= 0.6 ? 'aglomerat' : 'liber');

// Program fictiv: [scenă, artist, de la, până la, cât de mult atrage (0..1)]
const LINEUP: [string, string, number, number, number][] = [
  ['Main Stage', 'Aurora Drift', 17, 18.5, 0.35], ['Main Stage', 'Kinetic Bloom', 19, 20.5, 0.5],
  ['Main Stage', 'Nova Lumen', 21, 22.75, 0.85], ['Main Stage', 'Bass Theory', 23, 24.75, 0.7],
  ['Arena', 'Velvet Static', 18, 19.5, 0.4], ['Arena', 'Midnight Choir', 20, 21.5, 0.55], ['Arena', 'Neon Tide', 22.5, 24, 0.45],
  ['Silent Disco', 'DJ set', 20, 26, 0.25],
];

const ZONES = [
  { id: 'Main Stage', cap: 1500, kind: 'scenă' },
  { id: 'Arena', cap: 700, kind: 'scenă' },
  { id: 'Silent Disco', cap: 250, kind: 'scenă' },
  { id: 'Bar Central', cap: 260, kind: 'bar' },
  { id: 'Food court', cap: 420, kind: 'mâncare' },
  { id: 'Chioșcuri', cap: 90, kind: 'chioșc' },
] as const;

const PRODUCTS = [['Bere', 0.44], ['Cocktailuri', 0.2], ['Apă & sucuri', 0.16], ['Mâncare', 0.13], ['Merch', 0.07]] as const;

const logistic = (x: number, mid: number, k: number) => 1 / (1 + Math.exp(-(x - mid) * k));
/** zgomot mic, determinist pe slot: același moment arată la fel pe orice ecran */
const jitter = (seed: number) => { const s = Math.sin(seed * 12.9898) * 43758.5453; return (s - Math.floor(s)) - 0.5; };
const hhmm = (h: number) => { const m = Math.round(h * 60); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

function model(sold: number, show: number, t: number) {
  const willCome = Math.round(sold * show);
  const cameAt = (h: number) => willCome * (logistic(h, 18.6, 1.5) - logistic(START, 18.6, 1.5)) / (1 - logistic(START, 18.6, 1.5));
  const leftAt = (h: number) => cameAt(h) * 0.92 * logistic(h, 25, 1.8);
  const insideAt = (h: number) => Math.max(0, cameAt(h) - leftAt(h));

  const series: { h: number; inside: number; arrivals: number }[] = [];
  for (let h = START; h <= t + 1e-9; h += SLOT) {
    series.push({ h, inside: Math.round(insideAt(h) * (1 + jitter(h) * 0.03)), arrivals: Math.max(0, Math.round((cameAt(h) - cameAt(h - SLOT)) * (1 + jitter(h + 7) * 0.12))) });
  }
  const came = Math.round(cameAt(t));
  const inside = Math.round(insideAt(t));

  // cât atrage fiecare zonă acum
  const pull: Record<string, number> = { 'Main Stage': 0.08, Arena: 0.05, 'Silent Disco': 0.02, 'Bar Central': 0.13, 'Food court': 0.12, 'Chioșcuri': 0.03 };
  const playing: Record<string, string> = {};
  for (const [stage, artist, a, b, w] of LINEUP) {
    if (t >= a && t < b) { pull[stage] = (pull[stage] ?? 0) + w; playing[stage] = artist; }
  }
  // în pauze lumea merge la bar și la mâncare
  const anyBig = Object.keys(playing).some(s => s !== 'Silent Disco');
  if (!anyBig) { pull['Bar Central']! += 0.25; pull['Food court']! += 0.2; }
  const total = Object.values(pull).reduce((x, y) => x + y, 0) + 0.35; // 0.35 = pe drum, la toalete, în zona liberă
  const zones = ZONES.map((z, i) => {
    const n = Math.min(Math.round(z.cap * 1.08), Math.round((inside * (pull[z.id] ?? 0) / total) * (1 + jitter(t * 4 + i) * 0.06)));
    const pct = n / z.cap;
    return { ...z, n, pct, status: statusOf(pct), playing: playing[z.id] };
  });

  // vânzări: ~0,13 lei pe om pe minut petrecut înăuntru, cu vârf seara
  let revenue = 0;
  for (const p of series) revenue += p.inside * 15 * 0.13 * (p.h > 20 ? 1.25 : 1);
  revenue = Math.round(revenue);

  return { willCome, came, inside, left: Math.max(0, came - inside), series, zones, revenue };
}

export default function Simulation() {
  const [sold, setSold] = useState(5000);
  const [show, setShow] = useState(0.62);
  const [t, setT] = useState(21.25);
  const [playing, setPlaying] = useState(true);
  const [table, setTable] = useState(false);
  const real = usePoll(() => board.stats(), 3000).data;

  // derularea zilei: 15 minute de festival la fiecare 2 secunde
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setT(v => (v + SLOT > END ? START + 4 : v + SLOT)), 2000);
    return () => clearInterval(id);
  }, [playing]);

  const m = useMemo(() => model(sold, show, t), [sold, show, t]);
  const realCame = real?.came ?? 0;
  const realInside = real?.inside ?? 0;
  const came = m.came + realCame;
  const inside = m.inside + realInside;
  const rank = { plin: 2, aglomerat: 1, liber: 0 } as const;
  const busiest = [...m.zones].sort((a, b) => rank[b.status] - rank[a.status] || b.n - a.n)[0]!;
  const calmest = [...m.zones].filter(z => z.kind !== 'scenă').sort((a, b) => a.pct - b.pct)[0]!;

  return (
    <>
      <div className="sim-banner" role="note">
        <FlaskConical size={16} /> <b>SIMULARE</b> Date generate pentru demonstrație, la scară de festival. Datele reale de pe placă se adună peste ele și apar separat.
      </div>

      <Title kicker="Simulare · Day & Night Festival" sub="Mută cursoarele ca să vezi ce se întâmplă cu alt număr de bilete sau altă rată de prezență. Ziua se derulează singură: 15 minute la fiecare 2 secunde.">
        Festivalul la scară mare
      </Title>

      <div className="sim-controls">
        <label>
          <span>Bilete vândute</span>
          <b>{sold.toLocaleString('ro-RO')}</b>
          <input type="range" min={300} max={20000} step={100} value={sold} onChange={e => setSold(+e.target.value)} />
        </label>
        <label>
          <span>Rata de prezență</span>
          <b>{Math.round(show * 100)}%</b>
          <input type="range" min={0.1} max={0.95} step={0.01} value={show} onChange={e => setShow(+e.target.value)} />
        </label>
        <label className="sim-time">
          <span>Ora în festival</span>
          <b>{hhmm(t)}</b>
          <input type="range" min={START} max={END} step={SLOT} value={t} onChange={e => { setPlaying(false); setT(+e.target.value); }} />
        </label>
        <button className="sim-play" onClick={() => setPlaying(p => !p)} aria-label={playing ? 'Oprește derularea' : 'Pornește derularea'}>
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
      </div>

      <Funnel sold={sold} willCome={m.willCome} came={came} inside={inside} realCame={realCame} realInside={realInside} />

      <div className="grid-2">
        <Panel title="Oameni în festival, azi" aside={<span className="sim-tag">simulat</span>}>
          <AreaChart data={m.series} t={t} />
        </Panel>
        <Panel title="Ce recomandă sistemul" aside={<span className="sim-tag">simulat</span>}>
          <ul className="sim-insights">
            <li>
              <StatusMark s={busiest.status} />
              <div><b>{busiest.id}</b> e la {Math.round(busiest.pct * 100)}% din capacitate{busiest.playing ? ` (cântă ${busiest.playing})` : ''}.</div>
            </li>
            <li>
              <StatusMark s={calmest.status} />
              <div><b>{calmest.id}</b> e cel mai liber acum: {calmest.n} oameni din {calmest.cap}.</div>
            </li>
            <li>
              <Lightbulb size={16} className="sim-status sim-neutral" aria-hidden />
              <div>
                {busiest.status === 'plin'
                  ? <>Trimite o notificare în aplicație: „Coadă mică la <b>{calmest.id}</b> acum”. Mai pune un agent la intrarea în <b>{busiest.id}</b>.</>
                  : busiest.status === 'aglomerat'
                    ? <>Urmărește <b>{busiest.id}</b>: dacă trece de 85%, oprește accesul și redirecționează spre <b>{calmest.id}</b>.</>
                    : <>Totul e în parametri. Nicio acțiune necesară.</>}
              </div>
            </li>
            <li>
              <Ticket size={16} className="sim-status sim-neutral" aria-hidden />
              <div>Din {sold.toLocaleString('ro-RO')} de bilete vândute vin {Math.round(show * 100)}%. {sold - m.willCome > 0 ? <>Cei {(sold - m.willCome).toLocaleString('ro-RO')} care nu vin pot primi o ofertă de revânzare a biletului în aplicație.</> : null}</div>
            </li>
          </ul>
        </Panel>
      </div>

      <Panel title="Aglomerație pe zone, acum" aside={
        <button className="sim-tabbtn" onClick={() => setTable(v => !v)} aria-pressed={table}><Table2 size={14} /> {table ? 'Grafic' : 'Tabel'}</button>
      }>
        {table ? <ZoneTable zones={m.zones} /> : <ZoneBars zones={m.zones} />}
        <p className="sim-legend">
          {(Object.keys(STATUS) as Status[]).map(s => <span key={s}><StatusMark s={s} /> {s === 'liber' ? 'liber (sub 60%)' : s === 'aglomerat' ? 'aglomerat (60–85%)' : 'plin (peste 85%)'}</span>)}
          <span className="sim-cap-key"><i /> capacitate</span>
        </p>
      </Panel>

      <div className="grid-2">
        <Panel title="Vânzări azi (bar, chioșcuri, aplicație)" aside={<span className="sim-tag">simulat</span>}>
          <div className="sim-money">{money(m.revenue + (real?.sales_total ?? 0))}</div>
          <p className="sim-small">din care reale, de pe placă: <b>{money(real?.sales_total ?? 0)}</b></p>
          <ul className="sim-hbars">
            {PRODUCTS.map(([name, share]) => (
              <li key={name}>
                <span>{name}</span>
                <div className="track"><motion.i animate={{ width: `${(share / PRODUCTS[0][1]) * 100}%` }} /></div>
                <b>{money(Math.round(m.revenue * share))}</b>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Program scene" aside={<span className="sim-tag">{hhmm(t)}</span>}>
          <ul className="sim-lineup">
            {LINEUP.map(([stage, artist, a, b]) => {
              const on = t >= a && t < b;
              const done = t >= b;
              return (
                <li key={stage + artist} data-on={on} data-done={done}>
                  <time>{hhmm(a)}–{hhmm(b)}</time>
                  <b>{artist}</b>
                  <span>{stage}</span>
                  {on && <em>acum</em>}
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>
    </>
  );
}

function StatusMark({ s }: { s: Status }) {
  const { color, Icon } = STATUS[s];
  return <Icon size={16} color={color} aria-label={s} className="sim-status" />;
}

function Funnel({ sold, willCome, came, inside, realCame, realInside }: { sold: number; willCome: number; came: number; inside: number; realCame: number; realInside: number }) {
  const steps = [
    { l: 'Bilete vândute', v: sold, h: 'toate canalele' },
    { l: 'Vor veni (estimat)', v: willCome, h: `${Math.round((willCome / sold) * 100)}% din bilete` },
    { l: 'Au intrat până acum', v: came, h: `din care ${realCame} reale, de pe placă` },
    { l: 'Înăuntru acum', v: inside, h: `din care ${realInside} reale · ${came - inside} au plecat` },
  ];
  return (
    <div className="sim-funnel">
      {steps.map((s, i) => (
        <div key={s.l} className="sim-step">
          <span className="stat-l">{s.l}</span>
          <motion.span className="stat-v" key={s.v} initial={{ opacity: 0.4 }} animate={{ opacity: 1 }}>{s.v.toLocaleString('ro-RO')}</motion.span>
          <div className="sim-step-bar"><motion.i animate={{ width: `${Math.max(1.5, (s.v / sold) * 100)}%` }} transition={{ type: 'spring', stiffness: 90, damping: 20 }} /></div>
          <span className="stat-h">{s.h}</span>
          {i < steps.length - 1 && <span className="sim-arrow" aria-hidden>→</span>}
        </div>
      ))}
    </div>
  );
}

function ZoneBars({ zones }: { zones: ReturnType<typeof model>['zones'] }) {
  const max = Math.max(...zones.map(z => Math.max(z.cap, z.n)));
  return (
    <ul className="sim-zones">
      {zones.map(z => (
        <li key={z.id} title={`${z.id}: ${z.n} oameni din ${z.cap} (${Math.round(z.pct * 100)}%)`}>
          <div className="sim-zone-name">
            <b>{z.id}</b>
            <span>{z.playing ? `cântă ${z.playing}` : z.kind}</span>
          </div>
          <div className="track">
            <motion.i style={{ background: STATUS[z.status].color }} animate={{ width: `${(z.n / max) * 100}%` }} transition={{ type: 'spring', stiffness: 90, damping: 20 }} />
            <span className="cap" style={{ left: `${(z.cap / max) * 100}%` }} />
          </div>
          <div className="sim-zone-val">
            <b>{z.n.toLocaleString('ro-RO')}</b>
            <span><StatusMark s={z.status} /> {z.status} · {Math.round(z.pct * 100)}%</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function ZoneTable({ zones }: { zones: ReturnType<typeof model>['zones'] }) {
  return (
    <table className="sim-table">
      <thead><tr><th>Zonă</th><th>Tip</th><th>Oameni</th><th>Capacitate</th><th>Ocupare</th><th>Stare</th></tr></thead>
      <tbody>
        {zones.map(z => (
          <tr key={z.id}><td>{z.id}</td><td>{z.kind}</td><td>{z.n}</td><td>{z.cap}</td><td>{Math.round(z.pct * 100)}%</td><td><StatusMark s={z.status} /> {z.status}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

function AreaChart({ data, t }: { data: { h: number; inside: number; arrivals: number }[]; t: number }) {
  const W = 640, H = 240, L = 44, R = 12, T = 14, B = 28;
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const yMax = Math.max(100, ...data.map(d => d.inside)) * 1.12;
  const nice = Math.pow(10, Math.floor(Math.log10(yMax)));
  const step = yMax / nice > 5 ? nice * 2 : yMax / nice > 2 ? nice : nice / 2;
  const x = (h: number) => L + ((h - START) / (END - START)) * (W - L - R);
  const y = (v: number) => T + (1 - v / yMax) * (H - T - B);
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(d.h).toFixed(1)},${y(d.inside).toFixed(1)}`).join('');
  const area = data.length ? `${line}L${x(data[data.length - 1]!.h).toFixed(1)},${y(0)}L${x(START)},${y(0)}Z` : '';
  const ticks: number[] = []; for (let v = 0; v <= yMax; v += step) ticks.push(v);
  const hd = hover != null ? data[hover] : undefined;

  const onMove = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect(); if (!r || !data.length) return;
    const h = START + (((e.clientX - r.left) / r.width) * W - L) / (W - L - R) * (END - START);
    const i = Math.round((h - START) / SLOT);
    setHover(i >= 0 && i < data.length ? i : null);
  };

  return (
    <div className="sim-chart">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Oameni în festival de la 12:00 până la ${hhmm(t)}; acum ${data[data.length - 1]?.inside ?? 0}`}
        onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        <defs>
          <linearGradient id="simfill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#d4ec5c" stopOpacity=".35" /><stop offset="1" stopColor="#d4ec5c" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map(v => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#262626" strokeWidth="1" />
            <text x={L - 8} y={y(v) + 4} textAnchor="end" className="ax">{v >= 1000 ? `${(v / 1000).toLocaleString('ro-RO')}k` : v}</text>
          </g>
        ))}
        {[12, 15, 18, 21, 24].map(h => <text key={h} x={x(h)} y={H - 8} textAnchor="middle" className="ax">{hhmm(h)}</text>)}
        <path d={area} fill="url(#simfill)" />
        <path d={line} fill="none" stroke="#d4ec5c" strokeWidth="2" strokeLinejoin="round" />
        {data.length > 0 && <circle cx={x(data[data.length - 1]!.h)} cy={y(data[data.length - 1]!.inside)} r="5" fill="#d4ec5c" stroke="#121212" strokeWidth="2" />}
        {hd && (
          <g>
            <line x1={x(hd.h)} x2={x(hd.h)} y1={T} y2={y(0)} stroke="#8c8c88" strokeDasharray="3 3" />
            <circle cx={x(hd.h)} cy={y(hd.inside)} r="5" fill="#d4ec5c" stroke="#121212" strokeWidth="2" />
          </g>
        )}
        <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="transparent" />
      </svg>
      {hd && (
        <div className="sim-tip" style={{ left: `${(x(hd.h) / W) * 100}%` }}>
          <b>{hhmm(hd.h)}</b>
          <span>{hd.inside.toLocaleString('ro-RO')} înăuntru</span>
          <span>+{hd.arrivals.toLocaleString('ro-RO')} au intrat în 15 min</span>
        </div>
      )}
    </div>
  );
}
