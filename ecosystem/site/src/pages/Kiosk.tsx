import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Lock, LockOpen, Minus, Plus, ScanFace, ShoppingBag, Wallet, X } from 'lucide-react';
import { clock, identifyText, money, type Account, type Product } from '@shared/api';
import { board, usePoll } from '../board';
import { Empty, Initials, Panel, Pill, Title } from '../ui';

const PIN = '1234';            // cod de siguranță demonstrativ pentru blocare/deblocare
const IDLE_MS = 90_000;        // sesiunea se închide singură

type Sheet = null | 'buy' | 'topup' | 'block';

export default function Kiosk() {
  const [phase, setPhase] = useState<'start' | 'scan' | 'account'>('start');
  const [error, setError] = useState('');
  const [acc, setAcc] = useState<Account | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const log = usePoll(() => board.gateLog(), 3000);

  const close = useCallback(() => { setPhase('start'); setAcc(null); setSheet(null); setError(''); }, []);
  const touch = useCallback(() => { clearTimeout(idle.current); idle.current = setTimeout(close, IDLE_MS); }, [close]);
  useEffect(() => () => clearTimeout(idle.current), []);

  const reload = async (uid: string) => { try { setAcc(await board.account(uid)); } catch { /* păstrăm ce avem */ } };

  const start = async () => {
    setError(''); setPhase('scan');
    const r = await board.identify('kiosk', 'chiosc-1');
    if (r.status !== 'MATCH' || !r.uid) { setError(identifyText[r.status]); setPhase('start'); return; }
    try { setAcc(await board.account(r.uid)); setPhase('account'); touch(); }
    catch (e) { setError((e as Error).message); setPhase('start'); }
  };

  const entries = acc && log.data ? log.data.log.filter(d => d.uid === acc.uid).slice(0, 6) : [];

  return (
    <>
      <Title kicker="Stația 02 · Chioșc" sub="Te uiți în cameră și îți vezi contul. Fără card, fără telefon: doar fața înregistrată la poartă sau în aplicație."
        right={phase === 'account' ? <button className="btn ghost" onClick={close}><X size={16} />Închide sesiunea</button> : undefined}>Chioșc</Title>
      <AnimatePresence mode="wait">
        {phase !== 'account' || !acc ? (
          <motion.div key="start" className="kiosk-start" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, scale: 0.98 }}>
            <div className={`scan-ring ${phase === 'scan' ? 'on' : ''}`}><ScanFace size={58} /></div>
            <h2>{phase === 'scan' ? 'Privește camera 3D…' : 'Apasă Start și privește camera'}</h2>
            <p className="sub">Camera pornește doar când apeși Start. Identificarea durează câteva secunde.</p>
            {error && <p className="err" role="alert">{error}</p>}
            <button className="btn xl" disabled={phase === 'scan'} onClick={() => void start()}>{phase === 'scan' ? 'Se verifică…' : 'Start'}</button>
          </motion.div>
        ) : (
          <motion.div key="acc" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} onPointerDown={touch}>
            <div className="acc-head">
              <Initials name={acc.name} tone="ok" />
              <div>
                <h2>Salut, {acc.name.split(' ').slice(-1)[0]}!</h2>
                <p className="sub">{acc.inside ? `Ești în festival · ${acc.zone_name ?? 'înăuntru'}` : 'Nu ești înăuntru acum'}{acc.ticket ? ` · bilet ${acc.ticket}` : ''}</p>
              </div>
              <div className="acc-pills">
                <Pill tone={acc.inside ? 'ok' : ''}>{acc.inside ? 'În festival' : 'Afară'}</Pill>
                {acc.method && <Pill>{acc.method === 'qr' ? 'Intră cu QR' : 'Brățară NFC'}</Pill>}
                {acc.blocked && <Pill tone="bad">Card blocat</Pill>}
              </div>
            </div>
            <div className="grid-3">
              <Panel title="Sold" icon={<Wallet size={16} />}>
                <p className="money">{money(acc.balance)}</p>
                <div className="row">
                  <button className="btn" onClick={() => setSheet('buy')}><ShoppingBag size={16} />Cumpără cu fața</button>
                  <button className="btn ghost" onClick={() => setSheet('topup')}><Plus size={16} />Alimentează</button>
                </div>
              </Panel>
              <Panel title="Card / brățară">
                <p className="note">{acc.card ? <>Card <code>{acc.card}</code></> : 'Niciun card NFC asociat.'} {acc.method === 'qr' ? 'Codul QR din aplicație se blochează la fel.' : ''}</p>
                {acc.blocked
                  ? <button className="btn" onClick={() => setSheet('block')}><LockOpen size={16} />Deblochează</button>
                  : <button className="btn danger" onClick={() => setSheet('block')}><Lock size={16} />Blochează (pierdut / furat)</button>}
                <p className="note">Blocat: cardul sau codul QR intră doar împreună cu fața ta. Cu altă față pornește alarma.</p>
              </Panel>
              <Panel title="Intrări și ieșiri">
                {entries.length === 0 ? <Empty>Nicio trecere azi.</Empty> : (
                  <ul className="mini-list">{entries.map(d => <li key={d.id}><span className={d.exit ? '' : d.granted ? 'ok' : 'bad'}>{d.exit ? 'Ieșire' : d.granted ? 'Intrare' : 'Refuzat'}</span><span>{d.method}</span><time>{clock(d.ts)}</time></li>)}</ul>
                )}
              </Panel>
            </div>
            <Panel title="Ultimele plăți">
              {acc.transactions.length === 0 ? <Empty>Nicio plată încă.</Empty> : (
                <ul className="tx">{acc.transactions.slice(0, 8).map(t => (
                  <li key={t.id}><span>{t.kind === 'topup' ? 'Alimentare' : t.items.map(i => `${i.qty}× ${i.name}`).join(', ')}</span><span className="muted">{t.station}</span><b className={t.amount > 0 ? 'plus' : ''}>{t.amount > 0 ? '+' : ''}{money(t.amount)}</b><time>{clock(t.ts)}</time></li>
                ))}</ul>
              )}
            </Panel>
            <AnimatePresence>
              {sheet && <SheetHost key={sheet} kind={sheet} acc={acc} onClose={() => setSheet(null)} onDone={() => { void reload(acc.uid); }} />}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function SheetHost({ kind, acc, onClose, onDone }: { kind: Exclude<Sheet, null>; acc: Account; onClose: () => void; onDone: () => void }) {
  return (
    <motion.div className="sheet-bg" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
      <motion.div className="sheet" initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 60, opacity: 0 }} transition={{ type: 'spring', stiffness: 300, damping: 30 }} onClick={e => e.stopPropagation()}>
        <button className="x" onClick={onClose} aria-label="Închide"><X size={18} /></button>
        {kind === 'buy' && <BuySheet acc={acc} onDone={onDone} />}
        {kind === 'topup' && <TopupSheet acc={acc} onDone={onDone} />}
        {kind === 'block' && <BlockSheet acc={acc} onDone={onDone} />}
      </motion.div>
    </motion.div>
  );
}

export function Cart({ products, cart, setCart }: { products: Product[]; cart: Record<string, number>; setCart: (c: Record<string, number>) => void }) {
  return (
    <ul className="cart">
      {products.map(p => (
        <li key={p.id}>
          <div><b>{p.name}</b><span>{p.detail} · {money(p.price)}</span></div>
          <div className="qty">
            <button aria-label={`Scoate ${p.name}`} onClick={() => setCart({ ...cart, [p.id]: Math.max(0, (cart[p.id] ?? 0) - 1) })}><Minus size={14} /></button>
            <span>{cart[p.id] ?? 0}</span>
            <button aria-label={`Adaugă ${p.name}`} onClick={() => setCart({ ...cart, [p.id]: Math.min(20, (cart[p.id] ?? 0) + 1) })}><Plus size={14} /></button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function BuySheet({ acc, onDone }: { acc: Account; onDone: () => void }) {
  const cat = usePoll(() => board.catalog(), 60_000);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [step, setStep] = useState<'cart' | 'scan' | 'done'>('cart');
  const [msg, setMsg] = useState('');
  const products = cat.data?.products ?? [];
  const total = products.reduce((s, p) => s + (cart[p.id] ?? 0) * p.price, 0);
  const pay = async () => {
    setMsg(''); setStep('scan');
    const r = await board.identify('payment', 'chiosc-1');
    if (r.status !== 'MATCH' || r.uid !== acc.uid) { setMsg(r.status === 'MATCH' ? 'Fața nu e a titularului contului. Plata a fost anulată.' : identifyText[r.status]); setStep('cart'); return; }
    try {
      const res = await board.charge(acc.uid, Object.entries(cart).filter(([, q]) => q > 0).map(([id, qty]) => ({ id, qty })), 'chiosc-1');
      setMsg(`Plătit ${money(res.total)}. Sold nou: ${money(res.balance)}.`); setStep('done'); onDone();
    } catch (e) { setMsg((e as Error).message); setStep('cart'); }
  };
  return (
    <>
      <h3>Cumpără cu fața</h3>
      {step === 'done' ? <p className="ok-msg">{msg}</p> : (
        <>
          <Cart products={products} cart={cart} setCart={setCart} />
          <div className="sheet-foot">
            <span>Total <b>{money(total)}</b> · sold {money(acc.balance)}</span>
            <button className="btn" disabled={!total || step === 'scan'} onClick={() => void pay()}><ScanFace size={16} />{step === 'scan' ? 'Privește camera…' : 'Confirmă cu fața'}</button>
          </div>
          {msg && <p className="err">{msg}</p>}
        </>
      )}
    </>
  );
}

function TopupSheet({ acc, onDone }: { acc: Account; onDone: () => void }) {
  const [msg, setMsg] = useState('');
  const add = async (amount: number) => {
    try { const r = await board.topup(acc.uid, amount, 'chiosc-1'); setMsg(`Sold nou: ${money(r.balance)}`); onDone(); }
    catch (e) { setMsg((e as Error).message); }
  };
  return (
    <>
      <h3>Alimentează soldul</h3>
      <p className="note">Plata se face la casierie (simulat). Suma intră imediat în contul tău.</p>
      <div className="chips">{[20, 50, 100, 200].map(a => <button key={a} className="chip" onClick={() => void add(a)}>+{a} lei</button>)}</div>
      {msg && <p className="ok-msg">{msg}</p>}
    </>
  );
}

function BlockSheet({ acc, onDone }: { acc: Account; onDone: () => void }) {
  const [pin, setPin] = useState('');
  const [ok, setOk] = useState(false);
  const [msg, setMsg] = useState('');
  const block = !acc.blocked;
  const go = async () => {
    if (!ok || pin !== PIN) { setMsg('Bifează confirmarea și introdu codul corect.'); return; }
    try { await (block ? board.block(acc.uid) : board.unblock(acc.uid)); setMsg(block ? 'Blocat. Doar fața ta mai poate intra cu el.' : 'Deblocat. Merge din nou la poartă.'); onDone(); }
    catch (e) { setMsg((e as Error).message); }
  };
  return (
    <>
      <h3>{block ? 'Blochezi cardul?' : 'Deblochezi cardul?'}</h3>
      <p className="note">{block ? 'Dacă l-ai pierdut sau ți-a fost furat. Cine încearcă să intre cu el fără fața ta declanșează alarma.' : 'Doar dacă îl ai la tine.'}</p>
      <label className="check"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} />{block ? 'Confirm blocarea' : 'Confirm că am cardul'}</label>
      <div className="row">
        <input className="input pin" inputMode="numeric" maxLength={4} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} placeholder="Cod" aria-label="Cod de siguranță" />
        <button className={`btn ${block ? 'danger' : ''}`} onClick={() => void go()}>{block ? 'Blochează' : 'Deblochează'}</button>
      </div>
      <p className="note">Cod demo: <code>1234</code></p>
      {msg && <p className="ok-msg">{msg}</p>}
    </>
  );
}
