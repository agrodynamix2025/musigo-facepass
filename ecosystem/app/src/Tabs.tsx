import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { QRCodeSVG } from 'qrcode.react';
import { Lock, LockOpen, LogOut, MapPin, Minus, Nfc, Plus, Settings, ShoppingBag, Ticket, Wallet } from 'lucide-react';
import { clock, money, zoneLabel, type Catalog, type Me, type Zone } from '@shared/api';
import { app, server, session } from './api';
import { NowPlaying } from './NowPlaying';

type Tab = 'bilet' | 'magazin' | 'portofel' | 'harta' | 'cont';
const TABS: { id: Tab; label: string; icon: typeof Ticket }[] = [
  { id: 'bilet', label: 'Bilet', icon: Ticket },
  { id: 'magazin', label: 'Cumpără', icon: ShoppingBag },
  { id: 'portofel', label: 'Portofel', icon: Wallet },
  { id: 'harta', label: 'Hartă', icon: MapPin },
  { id: 'cont', label: 'Cont', icon: Settings },
];

export function Tabs({ me, setMe, onLogout }: { me: Me; setMe: (m: Me) => void; onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>('bilet');
  useEffect(() => {                         // starea biletului (înăuntru, sold, blocare) se reîmprospătează singură
    const t = setInterval(() => { app.me().then(setMe).catch(() => {}); }, 4000);
    return () => clearInterval(t);
  }, [setMe]);
  return (
    <div className="tabs-wrap">
      <AnimatePresence mode="wait">
        <motion.main key={tab} className="screen" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
          {tab === 'bilet' && <TicketTab me={me} />}
          {tab === 'magazin' && <ShopTab me={me} setMe={setMe} goWallet={() => setTab('portofel')} />}
          {tab === 'portofel' && <WalletTab me={me} setMe={setMe} />}
          {tab === 'harta' && <MapTab />}
          {tab === 'cont' && <AccountTab me={me} setMe={setMe} onLogout={onLogout} />}
        </motion.main>
      </AnimatePresence>
      <NowPlaying />
      <nav className="tabbar">
        {TABS.map(t => (
          <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
            {tab === t.id && <motion.span layoutId="tabbar" className="tabbar-pill" transition={{ type: 'spring', stiffness: 500, damping: 36 }} />}
            <t.icon size={20} /><span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

function Status({ me }: { me: Me }) {
  return (
    <div className="status-row">
      <span className={`chip ${me.inside ? 'in' : ''}`}>{me.inside ? `În festival · ${me.zone_name ?? ''}` : 'Încă afară'}</span>
      {me.blocked && <span className="chip bad">Blocat</span>}
      {me.has_face && <span className="chip">Fața salvată</span>}
    </div>
  );
}

function TicketTab({ me }: { me: Me }) {
  const first = me.name.split(' ')[0];
  return (
    <>
      <h1 className="hello">Salut, {first}!</h1>
      <Status me={me} />
      <motion.div className="ticket" initial={{ rotate: -2, y: 20 }} animate={{ rotate: 0, y: 0 }} transition={{ type: 'spring', stiffness: 140 }}>
        <div className="ticket-top">
          <span className="t-kind">{me.type.name}</span>
          <span className="t-fest">DAY & NIGHT · MAIN STAGE</span>
          <h2>{me.name}</h2>
          <code>{me.ticket_code}</code>
        </div>
        <div className="ticket-cut" />
        <div className="ticket-bottom">
          {me.qr && (
            <>
              <div className={`qr ${me.blocked ? 'dim' : ''}`}><QRCodeSVG value={me.qr} size={230} level="L" marginSize={2} /></div>
              <p>Arată codul camerei 3D (30–50 cm) la poartă, chioșc sau bar, apoi privește camera.</p>
            </>
          )}
          {me.method === 'nfc' && (
            <div className="nfc-box">
              <Nfc size={36} />
              <p><b>Sau intri cu brățara NFC.</b> Prima dată poarta îți salvează fața (cu brățara sau codul), apoi intri doar cu fața.</p>
            </div>
          )}
          {me.blocked && <p className="warn">Blocat: intri doar împreună cu fața ta. Cu altă față pornește alarma.</p>}
        </div>
      </motion.div>
      {me.extras.length > 0 && <p className="fine">Inclus: {me.extras.map(e => e.name).join(' · ')}</p>}
    </>
  );
}

function ShopTab({ me, setMe, goWallet }: { me: Me; setMe: (m: Me) => void; goWallet: () => void }) {
  const [cat, setCat] = useState<Catalog | null>(null);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<{ pickup: string; total: number } | null>(null);
  useEffect(() => { app.catalog().then(setCat).catch(e => setErr((e as Error).message)); }, []);
  const total = cat ? cat.products.reduce((s, p) => s + (cart[p.id] ?? 0) * p.price, 0) : 0;
  const add = (id: string, d: number) => setCart(c => ({ ...c, [id]: Math.max(0, Math.min(20, (c[id] ?? 0) + d)) }));
  const buy = async () => {
    setBusy(true); setErr('');
    try {
      const r = await app.order(Object.entries(cart).filter(([, q]) => q > 0).map(([id, qty]) => ({ id, qty })));
      setMe(r); setDone({ pickup: r.pickup, total: r.total }); setCart({});
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  if (done) return (
    <>
      <h1 className="hello">Comandă plătită</h1>
      <motion.div className="pickup" initial={{ scale: .9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
        <span>Cod de ridicare</span><b>{done.pickup}</b><p>Spune codul la bar. Ai plătit {money(done.total)} din portofel · sold {money(me.balance)}.</p>
      </motion.div>
      <button className="cta" onClick={() => setDone(null)}>Altă comandă</button>
    </>
  );
  return (
    <>
      <h1 className="hello">Cumpără</h1>
      <p className="fine">Plătești din portofel (sold {money(me.balance)}) și ridici de la bar cu un cod. La bar poți plăti și doar cu fața.</p>
      {!cat ? <p className="fine">{err || 'Se încarcă…'}</p> : (
        <ul className="tx-list shop">
          {cat.products.map(p => (
            <li key={p.id}>
              <div><b>{p.name}</b><span>{p.detail} · {money(p.price)}</span></div>
              <div className="qty">
                <button aria-label="Mai puțin" onClick={() => add(p.id, -1)} disabled={!cart[p.id]}><Minus size={16} /></button>
                <em>{cart[p.id] ?? 0}</em>
                <button aria-label="Mai mult" onClick={() => add(p.id, 1)}><Plus size={16} /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {err && <p className="err">{err}</p>}
      {total > me.balance && <button className="linkish" onClick={goWallet}>Sold insuficient — alimentează portofelul</button>}
      <button className="cta" disabled={!total || busy || total > me.balance} onClick={() => void buy()}>{busy ? 'Se plătește…' : total ? `Plătește ${money(total)}` : 'Alege ceva'}</button>
    </>
  );
}

function WalletTab({ me, setMe }: { me: Me; setMe: (m: Me) => void }) {
  const [err, setErr] = useState('');
  const add = async (a: number) => { setErr(''); try { setMe(await app.topup(a)); } catch (e) { setErr((e as Error).message); } };
  return (
    <>
      <h1 className="hello">Portofel</h1>
      <div className="balance-card">
        <span>Sold</span>
        <motion.b key={me.balance} initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>{money(me.balance)}</motion.b>
        <p>Plătești la bar și la chioșc doar cu fața. Nimic nu se scade fără Accept.</p>
      </div>
      <div className="chips">{[25, 50, 100].map(a => <button key={a} className="pill-btn" onClick={() => void add(a)}>+{a} lei</button>)}</div>
      <p className="fine">Alimentare demonstrativă — nu se plătește nimic real.</p>
      {err && <p className="err">{err}</p>}
      <h3 className="section-h">Istoric</h3>
      {me.transactions.length === 0 ? <p className="fine">Nicio plată încă.</p> : (
        <ul className="tx-list">
          {me.transactions.map(t => (
            <li key={t.id}>
              <div><b>{t.kind === 'topup' ? 'Alimentare' : t.items.map(i => `${i.qty}× ${i.name}`).join(', ')}</b><span>{t.station} · {clock(t.ts)}</span></div>
              <b className={t.amount > 0 ? 'plus' : ''}>{t.amount > 0 ? '+' : ''}{money(t.amount)}</b>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const TILES: { z: Zone; hue: string; area: string }[] = [
  { z: 'scena', hue: '#fa2d48', area: 'scena' }, { z: 'chiosc', hue: '#5e5ce6', area: 'chiosc' },
  { z: 'bar', hue: '#ff9f0a', area: 'bar' }, { z: 'poarta', hue: '#30b158', area: 'poarta' },
];

function MapTab() {
  const [m, setM] = useState<Awaited<ReturnType<typeof app.map>> | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    const load = () => app.map().then(r => { setM(r); setErr(''); }).catch(e => setErr((e as Error).message));
    void load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);
  return (
    <>
      <h1 className="hello">Harta</h1>
      <p className="fine">{m ? `${m.inside} oameni în festival acum.` : err || 'Se încarcă…'} Tu apari unde ai fost identificat ultima dată.</p>
      <div className="mini-map">
        {TILES.map((t, i) => (
          <motion.div key={t.z} className={`tile ${t.area} ${m?.me === t.z ? 'me' : ''}`} style={{ ['--hue' as string]: t.hue }}
            initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: i * 0.06 }}>
            <span>{zoneLabel[t.z]}</span>
            <b>{m?.zones[t.z] ?? 0}</b>
            {m?.me === t.z && <motion.em animate={{ scale: [1, 1.15, 1] }} transition={{ repeat: Infinity, duration: 1.4 }}>Tu ești aici</motion.em>}
          </motion.div>
        ))}
      </div>
    </>
  );
}

function AccountTab({ me, setMe, onLogout }: { me: Me; setMe: (m: Me) => void; onLogout: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState('');
  const [url, setUrl] = useState(server.get());
  const toggle = async () => {
    setErr('');
    try { setMe(await (me.blocked ? app.unblock() : app.block())); setConfirm(false); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <>
      <h1 className="hello">Cont</h1>
      <div className="card-box">
        <h3>{me.method === 'qr' ? 'Codul QR și cardul' : 'Brățara NFC'}</h3>
        <p>{me.blocked ? 'Blocat. Cine încearcă să intre cu el fără fața ta declanșează alarma.' : 'Dacă ai pierdut brățara sau telefonul, blochează-l: va merge doar împreună cu fața ta.'}</p>
        {!confirm
          ? <button className={`cta ${me.blocked ? '' : 'danger'}`} onClick={() => setConfirm(true)}>{me.blocked ? <><LockOpen size={18} />Deblochează</> : <><Lock size={18} />Blochează</>}</button>
          : <div className="row"><button className="ghost" onClick={() => setConfirm(false)}>Renunță</button><button className={`cta ${me.blocked ? '' : 'danger'}`} onClick={() => void toggle()}>Confirm</button></div>}
        {err && <p className="err">{err}</p>}
      </div>
      <div className="card-box">
        <h3>Biletul tău</h3>
        <p>{me.type.name} · {money(me.price)} · {me.method === 'qr' ? 'cod QR' : 'brățară NFC'}{me.method === 'qr' ? ` · selfie ${me.selfie ? '✓' : '—'} · buletin ${me.id_photo ? '✓' : '—'}` : ''}</p>
      </div>
      <div className="card-box">
        <h3>Conexiune</h3>
        <p>Adresa plăcii FacePass din Wi-Fi-ul festivalului.</p>
        <div className="row"><input className="inp" value={url} onChange={e => setUrl(e.target.value)} /><button className="ghost" onClick={() => server.set(url)}>Salvează</button></div>
      </div>
      <button className="ghost wide" onClick={() => { session.clear(); onLogout(); }}><LogOut size={18} />Ieși de pe acest telefon</button>
      <p className="fine">Biletul rămâne valabil la poartă (cardul, codul QR și fața), dar nu-l mai vezi în aplicație pe acest telefon.</p>
    </>
  );
}
