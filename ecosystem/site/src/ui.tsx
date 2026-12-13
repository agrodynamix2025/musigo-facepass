import { type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { BarChart3, DoorOpen, Map, Radio, Users, Wifi, WifiOff } from 'lucide-react';
import { board, usePoll } from './board';

export const nav = [
  { to: '/', label: 'Live', icon: Radio, end: true },
  { to: '/poarta', label: 'Poarta', icon: DoorOpen },
  { to: '/oameni', label: 'Oameni', icon: Users },
  { to: '/harta', label: 'Hartă', icon: Map },
  { to: '/simulare', label: 'Simulare', icon: BarChart3 },
];

/** Fundal ca în site-ul FacePass: negru editorial, grilă de puncte și o lumină lime discretă. */
export function Stage() {
  return (
    <div className="stage" aria-hidden>
      <span className="dots" />
      <span className="glow" />
    </div>
  );
}

/** Egalizator: bare care „cântă”. */
export function Equalizer({ bars = 18, className = '' }: { bars?: number; className?: string }) {
  return (
    <span className={`eq ${className}`} aria-hidden>
      {Array.from({ length: bars }, (_, i) => <i key={i} style={{ animationDelay: `${-(i * 137) % 900}ms`, animationDuration: `${700 + ((i * 211) % 600)}ms` }} />)}
    </span>
  );
}

/** Bandă LED care rulează (ca pe ecranele de lângă scenă). */
export function Ticker({ items }: { items: string[] }) {
  const line = items.length ? items : ['DAY & NIGHT FESTIVAL', 'INTRARE CU FAȚA', 'PLATĂ CU FAȚA', 'NFC · QR · CAMERA 3D'];
  const row = [...line, ...line];
  return (
    <div className="ticker" aria-hidden>
      <div className="ticker-row">{row.map((t, i) => <span key={i}>{t}<b>✦</b></span>)}</div>
    </div>
  );
}

export function Shell() {
  const loc = useLocation();
  const health = usePoll(() => board.health(), 4000);
  const online = !!health.data && !health.offline;
  return (
    <div className="shell">
      <Stage />
      <header className="topbar">
        <NavLink to="/" className="brand" aria-label="FacePass — live">
          <span className="logo-dot" />
          <span>FacePass</span>
          <em>ADMIN</em>
        </NavLink>
        <nav className="tabs" aria-label="Stații">
          {nav.map(n => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `tab${isActive ? ' on' : ''}`}>
              {({ isActive }) => (
                <>
                  {isActive && <motion.span layoutId="tab-pill" className="tab-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
                  <n.icon size={16} /><span>{n.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <span className={`board ${online ? 'ok' : 'down'}`} title={online ? 'Placa FacePass e conectată' : 'Placa nu răspunde'}>
          {online ? <Wifi size={15} /> : <WifiOff size={15} />}
          {online ? (health.data!.camera ? 'Placa · cameră 3D' : 'Placa · fără cameră') : 'Offline'}
        </span>
      </header>
      <LiveTicker />
      <AnimatePresence mode="wait">
        <motion.main key={loc.pathname} className="page"
          initial={{ opacity: 0, y: 14, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          exit={{ opacity: 0, y: -8, filter: 'blur(4px)' }} transition={{ duration: 0.32, ease: [0.2, 0.7, 0.2, 1] }}>
          <Outlet />
        </motion.main>
      </AnimatePresence>
    </div>
  );
}

function LiveTicker() {
  const log = usePoll(() => board.gateLog(), 4000);
  const items = (log.data?.log ?? []).slice(0, 10).map(d =>
    d.exit ? `${d.name.toUpperCase()} A IEȘIT` : d.granted ? `${d.name.toUpperCase()} A INTRAT · ${d.method.toUpperCase()}` : `REFUZAT · ${d.reason.toUpperCase()}`);
  return <Ticker items={items} />;
}

export function Title({ kicker, children, sub, right }: { kicker: string; children: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="title">
      <div>
        <p className="kicker">{kicker}</p>
        <h1>{children}</h1>
        {sub && <p className="sub">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

export function Panel({ children, className = '', title, icon, aside }: { children: ReactNode; className?: string; title?: ReactNode; icon?: ReactNode; aside?: ReactNode }) {
  return (
    <section className={`panel ${className}`}>
      {title && <header className="panel-h"><h2>{icon}{title}</h2>{aside}</header>}
      {children}
    </section>
  );
}

export function Stat({ label, value, hint, tone = '' }: { label: string; value: ReactNode; hint?: ReactNode; tone?: string }) {
  return (
    <div className={`stat ${tone}`}>
      <span className="stat-l">{label}</span>
      <motion.span key={String(value)} className="stat-v" initial={{ y: 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }}>{value}</motion.span>
      {hint && <span className="stat-h">{hint}</span>}
    </div>
  );
}

export function Pill({ tone = '', children }: { tone?: 'ok' | 'bad' | 'warn' | 'live' | ''; children: ReactNode }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Offline() {
  return <p className="empty">Placa FacePass nu răspunde. Pornește poarta (gate_interactive.py) și verifică rețeaua Wi-Fi.</p>;
}

export function Initials({ name, tone = '' }: { name: string; tone?: string }) {
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('');
  return <span className={`ini ${tone}`} aria-hidden>{ini || '?'}</span>;
}
