import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight, DoorOpen, Map, Users } from 'lucide-react';
import { clock, money, zoneLabel, type Zone } from '@shared/api';
import { board, usePoll } from '../board';
import { Empty, Initials, Offline, Panel, Pill, Stat, Title, Equalizer } from '../ui';

const stations = [
  { to: '/poarta', icon: DoorOpen, name: 'Poarta', text: 'Card NFC, cod QR și fața, verificate de camera 3D. Cine intră, cine iese.' },
  { to: '/oameni', icon: Users, name: 'Oameni', text: 'Cine a venit, la ce oră, cu ce bilet — și cine e înăuntru acum.' },
  { to: '/harta', icon: Map, name: 'Hartă', text: 'Unde a fost văzut fiecare ultima dată: poartă, chioșc, bar, scenă.' },
];

export default function Home() {
  const stats = usePoll(() => board.stats(), 2000);
  const log = usePoll(() => board.gateLog(), 1500);
  const s = stats.data;
  return (
    <>
      <section className="hero">
        <p className="kicker"><span className="onair">LIVE</span> Panou admin · Day & Night Festival</p>
        <h1 className="hero-h">
          <span>Toată lumea.</span>
          <span className="grad">În ritm</span>
        </h1>
        <p className="sub">Statistici live de pe placa FacePass: cine a intrat, câți sunt înăuntru, vânzări și unde sunt oamenii. Pentru organizatori.</p>
        <div className="hero-live">
          <motion.span className="big" key={s?.inside ?? '-'} initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>{s?.inside ?? '–'}</motion.span>
          <span className="big-l">oameni în festival<br /><span className="muted">chiar acum</span></span>
          <Equalizer bars={22} className="eq-big" />
        </div>
      </section>

      {stats.offline && !s ? <Offline /> : (
        <div className="stats">
          <Stat label="Au venit azi" value={s?.came ?? '–'} hint="au trecut de poartă cel puțin o dată" />
          <Stat label="Bilete din aplicație" value={s?.app_tickets ?? '–'} hint={`din ${s?.registered ?? '–'} participanți`} />
          <Stat label="Vânzări bar + chioșc" value={s ? money(s.sales_total) : '–'} hint={`${s?.sales_count ?? 0} plăți cu fața`} tone="warm" />
          <Stat label="Lângă scenă" value={s?.zones.scena ?? '–'} hint="estimat din activitate" tone="cool" />
        </div>
      )}

      <div className="grid-2">
        <Panel title="Ce se întâmplă la poartă" aside={<Pill tone="live">live</Pill>}>
          {!log.data ? <Empty>Se încarcă…</Empty> : log.data.log.length === 0 ? <Empty>Nicio trecere încă.</Empty> : (
            <ul className="feed">
              <AnimatePresence initial={false}>
                {log.data.log.slice(0, 8).map(d => (
                  <motion.li key={d.id} layout initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}>
                    <Initials name={d.name} tone={d.exit ? '' : d.granted ? 'ok' : 'bad'} />
                    <div><b>{d.name}</b><span>{d.reason} · {d.method}</span></div>
                    <time>{clock(d.ts)}</time>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          )}
        </Panel>
        <Panel title="Pe zone">
          {s ? (
            <ul className="zones">
              {(['poarta', 'chiosc', 'bar', 'scena'] as Zone[]).map(z => {
                const n = s.zones[z] ?? 0;
                const pct = s.inside ? Math.round((n / s.inside) * 100) : 0;
                return (
                  <li key={z}>
                    <span>{zoneLabel[z]}</span>
                    <div className="bar"><motion.i initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ type: 'spring', stiffness: 120, damping: 20 }} /></div>
                    <b>{n}</b>
                  </li>
                );
              })}
            </ul>
          ) : <Empty>Se încarcă…</Empty>}
          <Link to="/harta" className="link">Deschide harta <ArrowUpRight size={15} /></Link>
        </Panel>
      </div>

      <Title kicker="Stații" sub="Fiecare stație e un ecran din festival. Toate citesc aceleași date de pe placă.">Unde vrei să mergi?</Title>
      <div className="cards">
        {stations.map((st, i) => (
          <motion.div key={st.to} initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.05 }}>
            <Link to={st.to} className="card">
              <st.icon size={22} />
              <h3>{st.name}</h3>
              <p>{st.text}</p>
              <ArrowUpRight className="card-go" size={18} />
            </Link>
          </motion.div>
        ))}
      </div>
    </>
  );
}
