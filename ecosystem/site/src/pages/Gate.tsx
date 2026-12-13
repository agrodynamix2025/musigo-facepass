import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Camera, Check, LogOut, QrCode, ShieldAlert, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { clock } from '@shared/api';
import { board, cameraUrl, usePoll } from '../board';
import { Empty, Initials, Offline, Panel, Pill, Title } from '../ui';

const STATE: Record<string, { tone: string; title: string; text: string }> = {
  IDLE: { tone: 'idle', title: 'Gata de citire', text: 'Apropie cardul, arată codul QR sau privește camera.' },
  SCANNING: { tone: 'scan', title: 'Se verifică…', text: 'Privește camera 3D.' },
  SUCCESS: { tone: 'ok', title: 'Acces permis', text: '' },
  ERROR: { tone: 'bad', title: 'Acces refuzat', text: '' },
  FRAUD: { tone: 'alarm', title: 'Alarmă', text: '' },
};
const REASON: Record<string, string> = {
  'Card furat!': 'Card raportat pierdut sau furat', 'Fata nu corespunde!': 'Fața nu corespunde biletului',
  'Poza/ecran detectat!': 'Poză sau ecran în loc de persoană', 'Incercati din nou': 'Fața nu s-a văzut clar — încearcă din nou',
  'Card necunoscut': 'Card necunoscut', 'Cod necunoscut': 'Cod QR necunoscut', 'Bilet invalid': 'Bilet invalid',
};

export default function Gate() {
  const ev = usePoll(() => board.events(0), 700);
  const log = usePoll(() => board.gateLog(), 1500);
  const st = ev.data?.state ?? { state: 'IDLE', text: '' };
  const view = STATE[st.state] ?? STATE.IDLE;
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<number | null>(null);

  const exit = async (pid: number) => {
    setBusy(pid);
    try {
      const r = await board.exit(pid);
      setNote(`Ieșire înregistrată: ${r.name}.${r.face_deleted ? ' Fața a fost ștearsă de pe poartă — la următoarea intrare apropie cardul sau codul QR.' : ''}`);
    } catch (e) { setNote((e as Error).message); }
    setBusy(null);
    log.refresh();
  };

  return (
    <>
      <Title kicker="Stația 01 · Poarta A" sub="Ecranul de la intrare, oglindit live de pe placă. Decizia se ia pe dispozitiv: card NFC sau cod QR, apoi fața verificată de camera 3D.">Poarta</Title>
      {ev.offline && !ev.data ? <Offline /> : (
        <div className="grid-2 gate-top">
          <motion.div className={`gate-screen ${view.tone}`} layout>
            <AnimatePresence mode="wait">
              <motion.div key={st.state + st.text} initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
                <span className="gate-icon">{view.tone === 'ok' ? <Check size={46} /> : view.tone === 'bad' || view.tone === 'alarm' ? (view.tone === 'alarm' ? <ShieldAlert size={46} /> : <X size={46} />) : <span className="pulse" />}</span>
                <h2>{view.title}</h2>
                <p>{st.state === 'SUCCESS' ? `Bine ai venit, ${st.text}!` : st.state === 'SCANNING' && st.text && st.text !== 'CARD' ? `${st.text} · privește camera` : REASON[st.text] ?? (st.text || view.text)}</p>
              </motion.div>
            </AnimatePresence>
          </motion.div>
          <Panel title="Ce vede camera 3D" icon={<Camera size={16} />} className="cam-panel">
            <img className="cam" src={cameraUrl()} alt="Imaginea live a camerei 3D a porții" />
          </Panel>
        </div>
      )}

      <div className="grid-2">
        <Panel title="Ultimele treceri" aside={<Pill tone="live">live</Pill>}>
          {!log.data ? <Empty>Se încarcă…</Empty> : log.data.log.length === 0 ? <Empty>Nicio trecere încă.</Empty> : (
            <ul className="feed">
              <AnimatePresence initial={false}>
                {log.data.log.slice(0, 14).map(d => (
                  <motion.li key={d.id} layout initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}>
                    <Initials name={d.name} tone={d.exit ? '' : d.granted ? 'ok' : 'bad'} />
                    <div><b>{d.name}</b><span>{d.reason} · {d.method}{d.similarity != null ? ` · ${Math.round(d.similarity * 100)}%` : ''}</span></div>
                    <time>{clock(d.ts)}</time>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          )}
        </Panel>
        <Panel title={`Înăuntru acum · ${log.data?.inside.length ?? 0}`}>
          {!log.data ? <Empty>Se încarcă…</Empty> : log.data.inside.length === 0 ? <Empty>Nimeni nu e înăuntru.</Empty> : (
            <ul className="people-mini">
              {log.data.inside.map(p => (
                <li key={p.participant_id}>
                  <Initials name={p.name} tone="ok" />
                  <b>{p.name}</b>
                  <button className="btn ghost sm" disabled={busy === p.participant_id} onClick={() => void exit(p.participant_id)}><LogOut size={14} />Ieșire</button>
                </li>
              ))}
            </ul>
          )}
          <p className="note">La ieșire, poarta uită fața persoanei. Următoarea intrare cere din nou cardul sau codul QR.</p>
          {note && <p className="note strong" role="status">{note}</p>}
        </Panel>
      </div>

      <QrTools />
    </>
  );
}

function QrTools() {
  const [name, setName] = useState('');
  const [res, setRes] = useState<{ name: string; ticket_code: string; payload: string; existing: boolean; has_face: boolean } | null>(null);
  const [err, setErr] = useState('');
  const last = usePoll(() => board.qrLast(), 800);
  const gen = async () => {
    setErr('');
    try { setRes(await board.qrCreate(name)); } catch (e) { setErr((e as Error).message); }
  };
  const l = last.data;
  return (
    <div className="grid-2">
      <Panel title="Generator de cod QR" icon={<QrCode size={16} />}>
        <p className="note">Pentru cine nu are aplicația: scrii numele, iar codul se arată camerei 3D de la poartă. Prima dată poarta salvează fața; după aceea, codul trebuie să fie însoțit de aceeași față.</p>
        <form className="row" onSubmit={e => { e.preventDefault(); if (name.trim().length > 1) void gen(); }}>
          <input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Nume și prenume" maxLength={120} />
          <button className="btn" disabled={name.trim().length < 2}>Generează</button>
        </form>
        {err && <p className="err">{err}</p>}
        {res && (
          <motion.div className="qr-out" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
            <div className="qr-box"><QRCodeSVG value={res.payload} size={220} level="L" marginSize={2} /></div>
            <div>
              <b>{res.name}</b>
              <code>{res.ticket_code}</code>
              <span>{res.existing ? 'Participant existent' : 'Bilet nou'} · {res.has_face ? 'fața e salvată — la poartă se verifică' : 'fața se salvează la prima trecere'}</span>
            </div>
          </motion.div>
        )}
      </Panel>
      <Panel title="Ultimul cod QR citit de camera 3D">
        {!l?.enabled ? <Empty>Cititorul QR nu răspunde (pornește din nou poarta ca să-l activezi).</Empty>
          : !l.text ? <Empty>Niciun cod citit încă. Ține codul la 30–50 cm de cameră.</Empty> : (
            <div className="qr-last">
              <span className={`badge ${l.valid ? 'ok' : 'bad'}`}>{l.valid ? <Check size={18} /> : <X size={18} />}</span>
              <div>
                <b>{l.valid ? l.name ?? 'Cod valid · participant negăsit' : 'Nu e un cod FacePass'}</b>
                <code>{l.valid ? l.code : l.text}</code>
                <span>citit acum {l.age_s ?? 0} s</span>
              </div>
            </div>
          )}
      </Panel>
    </div>
  );
}
