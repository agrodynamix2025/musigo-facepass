import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, ArrowRight, Camera, Check, CreditCard, IdCard, Nfc, QrCode, Sparkles } from 'lucide-react';
import { money, type Catalog, type Me } from '@shared/api';
import { app, photoToDataUrl, session } from './api';
import { LineupMarquee } from './NowPlaying';

const STEPS = ['Bilet', 'Extra', 'Intrare', 'Datele tale', 'Plată'];

export function Welcome({ onBuy, onSettings }: { onBuy: () => void; onSettings: () => void }) {
  return (
    <div className="welcome">
      <motion.div className="sticker s1" animate={{ rotate: [-8, -4, -8] }} transition={{ duration: 5, repeat: Infinity }}>12–14 DEC</motion.div>
      <motion.div className="sticker s2" animate={{ rotate: [6, 10, 6] }} transition={{ duration: 6, repeat: Infinity }}>Main Stage</motion.div>
      <motion.h1 initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 120 }}>
        DAY<br /><span>&</span> NIGHT
      </motion.h1>
      <span className="eqa" aria-hidden>{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ animationDelay: `${-(i * 173) % 800}ms`, animationDuration: `${600 + ((i * 97) % 500)}ms` }} />)}</span>
      <div className="lineup"><span>Day & Night Festival</span><b>Live · DJ sets · Silent disco</b></div>
      <LineupMarquee />
      <p>Biletul, portofelul și intrarea la festival, într-o singură aplicație. Intri cu brățara sau cu un cod QR, apoi doar cu fața.</p>
      <button className="cta" onClick={onBuy}>Ia-ți biletul <ArrowRight size={20} /></button>
      <button className="linkish" onClick={onSettings}>Setări conexiune</button>
    </div>
  );
}

export function BuyFlow({ onDone, onCancel }: { onDone: (me: Me) => void; onCancel: () => void }) {
  const [cat, setCat] = useState<Catalog | null>(null);
  const [err, setErr] = useState('');
  const [step, setStep] = useState(0);
  const [type, setType] = useState('weekend');
  const [extras, setExtras] = useState<string[]>(['credit50']);
  const [method, setMethod] = useState<'qr' | 'nfc'>('qr');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [paying, setPaying] = useState(false);

  useEffect(() => { app.catalog().then(setCat).catch(e => setErr((e as Error).message)); }, []);
  if (!cat) return <div className="center-msg">{err || 'Se încarcă biletele…'}</div>;

  const ticket = cat.tickets.find(t => t.id === type)!;
  const total = ticket.price + cat.extras.filter(e => extras.includes(e.id)).reduce((s, e) => s + e.price, 0);
  const canNext = step === 3 ? name.trim().split(/\s+/).length >= 2 && consent : true;

  const pay = async () => {
    setPaying(true); setErr('');
    try {
      const r = await app.buy({ name, email, type, method, extras, consent });
      session.save(r.token);
      onDone(r);
    } catch (e) { setErr((e as Error).message); }
    setPaying(false);
  };

  return (
    <div className="flow">
      <header className="flow-h">
        <button className="icon-btn" onClick={() => (step ? setStep(step - 1) : onCancel())} aria-label="Înapoi"><ArrowLeft size={20} /></button>
        <div className="dots">{STEPS.map((s, i) => <span key={s} className={i <= step ? 'on' : ''} />)}</div>
        <span className="step-n">{step + 1}/{STEPS.length}</span>
      </header>
      <AnimatePresence mode="wait">
        <motion.section key={step} className="flow-body" initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: -40, opacity: 0 }} transition={{ duration: 0.22 }}>
          {step === 0 && (
            <>
              <h2>Ce bilet vrei?</h2>
              <div className="options">
                {cat.tickets.map(t => (
                  <button key={t.id} className={`opt ${type === t.id ? 'on' : ''}`} onClick={() => setType(t.id)}>
                    <span className="opt-t">{t.name}</span><span className="opt-d">{t.detail}</span><b>{money(t.price)}</b>
                  </button>
                ))}
              </div>
            </>
          )}
          {step === 1 && (
            <>
              <h2>Mai vrei ceva?</h2>
              <div className="options">
                {cat.extras.map(e => {
                  const on = extras.includes(e.id);
                  return (
                    <button key={e.id} className={`opt ${on ? 'on' : ''}`} onClick={() => setExtras(on ? extras.filter(x => x !== e.id) : [...extras, e.id])}>
                      <span className="opt-t">{e.name}</span><span className="opt-d">{e.detail}</span><b>+{money(e.price)}</b>
                      {on && <Check className="tick" size={18} />}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {step === 2 && (
            <>
              <h2>Cum intri la poartă?</h2>
              <div className="options">
                <button className={`opt big ${method === 'qr' ? 'on' : ''}`} onClick={() => setMethod('qr')}>
                  <QrCode size={28} /><span className="opt-t">Cod QR în telefon</span>
                  <span className="opt-d">Setare obligatorie în 2 pași: un selfie și o poză cu buletinul. La poartă arăți codul camerei 3D și ea verifică dacă ești tu.</span>
                </button>
                <button className={`opt big ${method === 'nfc' ? 'on' : ''}`} onClick={() => setMethod('nfc')}>
                  <Nfc size={28} /><span className="opt-t">Brățară NFC</span>
                  <span className="opt-d">Fără poze în aplicație. Ridici brățara la intrare; prima dată poarta îți salvează fața, apoi intri doar cu fața.</span>
                </button>
              </div>
            </>
          )}
          {step === 3 && (
            <>
              <h2>Pe cine trecem pe bilet?</h2>
              <label className="field"><span>Nume complet</span><input value={name} onChange={e => setName(e.target.value)} placeholder="Prenume Nume" autoComplete="name" /></label>
              <label className="field"><span>Email (opțional)</span><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="tu@exemplu.ro" autoComplete="email" /></label>
              <label className="consent"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
                <span>Sunt de acord ca fața mea să fie folosită doar pentru intrare, chioșc și plăți la acest festival. Datele stau pe dispozitivul festivalului (nu în cloud) și se șterg la final.</span></label>
            </>
          )}
          {step === 4 && (
            <>
              <h2>Plată</h2>
              <div className="receipt">
                <div><span>{ticket.name}</span><b>{money(ticket.price)}</b></div>
                {cat.extras.filter(e => extras.includes(e.id)).map(e => <div key={e.id}><span>{e.name}</span><b>{money(e.price)}</b></div>)}
                <div className="sum"><span>Total</span><b>{money(total)}</b></div>
              </div>
              <div className="fake-card"><CreditCard size={20} /><span>•••• 4242 · demo</span><em>Nu se plătește nimic real.</em></div>
              {err && <p className="err">{err}</p>}
            </>
          )}
        </motion.section>
      </AnimatePresence>
      <footer className="flow-f">
        {step < 4
          ? <button className="cta" disabled={!canNext} onClick={() => setStep(step + 1)}>Continuă <ArrowRight size={20} /></button>
          : <button className="cta" disabled={paying} onClick={() => void pay()}>{paying ? 'Se emite biletul…' : `Plătește ${money(total)}`}</button>}
      </footer>
    </div>
  );
}

/** Setarea obligatorie în 2 pași pentru intrarea cu cod QR: selfie, apoi buletinul. */
export function QrSetup({ me, onDone }: { me: Me; onDone: (me: Me) => void }) {
  const step = me.selfie ? 2 : 1;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [preview, setPreview] = useState('');

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setErr(''); setBusy(true);
    try {
      const data = await photoToDataUrl(file);
      setPreview(data);
      const r = step === 1 ? await app.selfie(data) : await app.idPhoto(data);
      setPreview('');
      onDone(r);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };

  return (
    <div className="flow">
      <header className="flow-h center">
        <span className="badge-step">Pasul {step} din 2</span>
      </header>
      <AnimatePresence mode="wait">
        <motion.section key={step} className="flow-body setup" initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="setup-icon">{step === 1 ? <Camera size={40} /> : <IdCard size={40} />}</div>
          <h2>{step === 1 ? 'Un selfie' : 'Poza buletinului'}</h2>
          <p>{step === 1
            ? 'Din față, cu lumină bună, doar tu în cadru. La poartă, camera 3D compară fața ta cu această poză: dacă nu seamănă, pornește alarma.'
            : 'Fața și datele să se vadă clar. Poza se păstrează criptat pe dispozitivul festivalului, pentru verificare la nevoie, și se șterge la final.'}</p>
          {preview && <img className="preview" src={preview} alt="" />}
          {err && <p className="err">{err}</p>}
          <label className={`cta ${busy ? 'disabled' : ''}`}>
            {busy ? 'Se verifică…' : step === 1 ? 'Fă selfie-ul' : 'Fotografiază buletinul'}
            <input type="file" accept="image/*" capture={step === 1 ? 'user' : 'environment'} hidden disabled={busy} onChange={e => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <p className="fine"><Sparkles size={14} /> Codul QR apare după ambii pași.</p>
        </motion.section>
      </AnimatePresence>
    </div>
  );
}
