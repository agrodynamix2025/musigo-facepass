import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, RotateCcw, ScanFace, X } from 'lucide-react';
import { identifyText, money, type Identify } from '@shared/api';
import { board, usePoll } from '../board';
import { Panel, Title } from '../ui';
import { Cart } from './Kiosk';

type Step = 'cart' | 'scan' | 'confirm' | 'done' | 'failed';

export default function Bar() {
  const cat = usePoll(() => board.catalog(), 60_000);
  const products = cat.data?.products ?? [];
  const [cart, setCart] = useState<Record<string, number>>({});
  const [step, setStep] = useState<Step>('cart');
  const [who, setWho] = useState<Identify | null>(null);
  const [msg, setMsg] = useState('');
  const lines = products.filter(p => (cart[p.id] ?? 0) > 0);
  const total = lines.reduce((s, p) => s + cart[p.id] * p.price, 0);

  const reset = () => { setCart({}); setStep('cart'); setWho(null); setMsg(''); };
  const ask = async () => {                         // „Cere plata”: scanarea pornește imediat
    setMsg(''); setStep('scan');
    const r = await board.identify('payment', 'bar-1');
    if (r.status !== 'MATCH' || !r.uid) { setMsg(identifyText[r.status]); setStep('failed'); return; }
    setWho(r); setStep('confirm');
  };
  const accept = async () => {
    if (!who?.uid) return;
    try {
      const r = await board.charge(who.uid, lines.map(p => ({ id: p.id, qty: cart[p.id] })), 'bar-1');
      setMsg(`Plătit ${money(r.total)} · sold rămas ${money(r.balance)}`); setStep('done');
    } catch (e) { setMsg((e as Error).message); setStep('failed'); }
  };

  return (
    <>
      <Title kicker="Stația 03 · Bar" sub="Barmanul pune produsele, clientul vede comanda pe ecranul lui, se uită în cameră și apasă Accept. Nimic nu se plătește fără Accept.">Bar</Title>
      <div className="grid-2">
        <Panel title="Ecranul barmanului">
          <Cart products={products} cart={cart} setCart={c => { if (step === 'cart' || step === 'failed') setCart(c); }} />
          <div className="sheet-foot">
            <span>Total <b>{money(total)}</b></span>
            <div className="row">
              <button className="btn ghost" onClick={reset}><RotateCcw size={16} />Comandă nouă</button>
              <button className="btn" disabled={!total || step === 'scan' || step === 'confirm'} onClick={() => void ask()}><ScanFace size={16} />Cere plata</button>
            </div>
          </div>
        </Panel>
        <Panel title="Ecranul clientului" className="client">
          <AnimatePresence mode="wait">
            <motion.div key={step} className="client-screen" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              {step === 'cart' && (
                <>
                  <p className="kicker">Comanda ta</p>
                  {lines.length === 0 ? <p className="muted">Așteptăm comanda…</p> : (
                    <ul className="order">{lines.map(p => <li key={p.id}><span>{cart[p.id]}× {p.name}</span><b>{money(cart[p.id] * p.price)}</b></li>)}</ul>
                  )}
                  <p className="client-total">{money(total)}</p>
                </>
              )}
              {step === 'scan' && (<><div className="scan-ring on"><ScanFace size={52} /></div><h3>Privește camera 3D</h3><p className="muted">Identificarea nu plătește singură. Urmează confirmarea ta.</p></>)}
              {step === 'confirm' && who && (
                <>
                  <p className="kicker">Plătește {who.name}</p>
                  <p className="client-total">{money(total)}</p>
                  <div className="row center">
                    <button className="btn ghost" onClick={reset}><X size={16} />Refuz</button>
                    <button className="btn xl" onClick={() => void accept()}><Check size={18} />Accept</button>
                  </div>
                </>
              )}
              {step === 'done' && (<><span className="badge ok big"><Check size={34} /></span><h3>Plată reușită</h3><p className="muted">{msg}</p><button className="btn" onClick={reset}>Comandă nouă</button></>)}
              {step === 'failed' && (<><span className="badge bad big"><X size={34} /></span><h3>Nu s-a putut plăti</h3><p className="muted">{msg}</p><button className="btn" onClick={() => void ask()}><ScanFace size={16} />Încearcă din nou</button></>)}
            </motion.div>
          </AnimatePresence>
        </Panel>
      </div>
    </>
  );
}
