import { createFileRoute, Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Check, X, ScanFace, QrCode, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CameraPanel, Clock, DemoPanel, DeviceFrame, MethodPicker, ParticipantSelect } from '@/components/facepass/shared';
import { useFacePass } from '@/features/facepass/store';
import { methodNames, type Method } from '@/features/facepass/simulation';
import { cn } from '@/lib/utils';
import { faceServiceEnabled, gateText, markExit, useGateLog, useGateMirror } from '@/features/facepass/face-client';

export const Route = createFileRoute('/intrare')({
  head: () => ({ meta: [{ title: 'Stand de intrare — FacePass' }, { name: 'description', content: 'Ecranul standului de acces FacePass: privești camera sau scanezi biletul și intri în festival.' }, { property: 'og:title', content: 'Stand de intrare — FacePass' }, { property: 'og:description', content: 'Privește camera sau scanează biletul. Bine ai venit la festival.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary_large_image' }] }),
  component: Gate,
});

type Result = { error: boolean; text: string; name: string; method: Method; direction: 'in' | 'out' };
const RESET_MS = 4500;

function Gate() {
  const { participants, entries, access } = useFacePass();
  const [id, setId] = useState('ana');
  const [method, setMethod] = useState<Method>('face');
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [uncertain, setUncertain] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const participant = participants.find(p => p.id === id);
  // Poarta reală: pagina oglindește live ce se întâmplă la poartă (decizia se ia pe dispozitiv).
  const gate = useGateMirror();
  if (!participant) return null;
  const liveScanning = !result && gate?.state === 'SCANNING';
  const liveResult: Result | null = !result && gate && ['SUCCESS', 'ERROR', 'FRAUD'].includes(gate.state)
    ? { error: gate.state !== 'SUCCESS', text: gate.state === 'SUCCESS' ? '' : gateText(gate.text), name: gate.state === 'SUCCESS' ? gate.text : '', method: 'face', direction: 'in' }
    : null;
  const shown = result ?? liveResult;
  const busy = scanning || liveScanning;
  const askCard = liveScanning && gate?.text === 'CARD';

  const simulateArrival = () => {
    setResult(null);
    setScanning(true);
    timers.current.push(setTimeout(() => {
      setScanning(false);
      const error = access(id, method, direction, uncertain);
      setResult({ error: Boolean(error), text: error || '', name: participant.name, method, direction });
      timers.current.push(setTimeout(() => setResult(null), RESET_MS));
    }, 1200));
  };

  return (
    <main className="site-width workspace">
      <div className="mb-8">
        <p className="eyebrow mb-3">Stand de acces · Poarta A</p>
        <h1 className="font-display text-3xl font-black uppercase tracking-tight sm:text-4xl">Ce vede participantul la intrare</h1>
      </div>

      <DeviceFrame className="mx-auto max-w-[1080px]" stand label="Stand intrare · ecran 24″ cu cameră și scaner QR" screenClassName="min-h-[560px]">
        <div className="screen-bar">
          <span className="flex items-center gap-2"><span className="status-dot" /> FacePass · Poarta A{faceServiceEnabled && <span className={cn('pill ml-2', gate ? 'pill-ok' : 'pill-muted')}>{gate ? 'Live · poarta reală' : 'Poarta reală offline'}</span>}</span>
          <span className={cn('pill', direction === 'in' ? 'pill-ok' : 'pill-muted')}>{direction === 'in' ? <ArrowDownLeft size={12} /> : <ArrowUpRight size={12} />}{direction === 'in' ? 'Intrare' : 'Ieșire'}</span>
          <Clock />
        </div>

        <div className="grid flex-1 items-center gap-10 p-8 md:grid-cols-[1fr_1.05fr] md:p-12">
          <CameraPanel method={liveScanning ? 'face' : method} scanning={busy} idle={!busy} />
          <div>
            <div className="mb-6 flex size-14 items-center justify-center rounded-full border border-border">{method === 'face' ? <ScanFace size={26} /> : <QrCode size={26} />}</div>
            <h2 className="display text-[48px] sm:text-[64px]">{askCard ? <>Apropie<br />cardul</> : busy ? 'Se verifică…' : method === 'face' ? <>Privește<br />camera</> : <>Scanează<br />biletul</>}</h2>
            <p className="mt-5 max-w-sm text-lg leading-relaxed text-muted-foreground">
              {method === 'face' ? 'Stai în fața ecranului. Identificarea durează o secundă.' : 'Ține codul QR din aplicație sub scaner.'}
            </p>
            <p className="mt-8 flex items-center gap-2 text-sm text-muted-foreground"><ShieldCheck size={16} className="text-primary" />Fața este opțională · poți intra oricând cu codul QR</p>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-[#161616] px-6 py-3.5 font-mono text-[10.5px] uppercase tracking-[0.12em] text-muted-foreground">
          <span>Bilet verificat automat</span>
          <span>Nicio fotografie salvată</span>
        </div>

        {shown && (() => { const result = shown; return (
          <div className={cn('screen-result', result.error ? 'bg-destructive' : 'bg-success')} role="status">
            <div className="mb-8 flex size-20 items-center justify-center rounded-full bg-ink text-inverse">{result.error ? <X size={38} /> : <Check size={38} />}</div>
            <p className="font-mono text-sm font-semibold uppercase tracking-[0.16em]">{result.error ? 'Acces refuzat' : result.direction === 'in' ? 'Acces permis' : 'Ieșire înregistrată'} · {methodNames[result.method]}</p>
            <h2 className="display mt-4 text-[56px] sm:text-[96px]">
              {result.error ? 'Oprește-te' : result.direction === 'in' ? `Bun venit, ${result.name.split(' ')[0]}!` : `La revedere, ${result.name.split(' ')[0]}!`}
            </h2>
            <p className="mt-5 max-w-2xl text-2xl font-medium">{result.error ? result.text : result.direction === 'in' ? 'Distracție plăcută la Day & Night.' : 'Te așteptăm înapoi.'}</p>
          </div>
        ); })()}
      </DeviceFrame>

      {faceServiceEnabled ? <RealGatePanel /> : (
      <DemoPanel title="Cine vine la poartă">
        <div className="grid gap-5 lg:grid-cols-[1fr_1fr_auto] lg:items-end">
          <ParticipantSelect value={id} onChange={v => { setId(v); setResult(null); }} />
          <div>
            <p className="form-label mb-0">Metodă</p>
            <MethodPicker value={method} onChange={v => { setMethod(v); setResult(null); }} />
          </div>
          <div className="segmented mb-5 self-end" role="group" aria-label="Sens">
            <button type="button" aria-pressed={direction === 'in'} onClick={() => setDirection('in')}>Intrare</button>
            <button type="button" aria-pressed={direction === 'out'} onClick={() => setDirection('out')}>Ieșire</button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4">
          {method === 'face' ? (
            <label className="flex items-center gap-2.5 text-sm text-muted-foreground">
              <input type="checkbox" checked={uncertain} onChange={e => setUncertain(e.target.checked)} className="size-4 accent-[var(--primary)]" />
              Simulează o identificare neconcludentă
            </label>
          ) : <span />}
          <Button className="h-12 rounded-full px-6 text-[15px] font-medium" disabled={scanning} onClick={simulateArrival}>
            {method === 'face' ? <ScanFace /> : <QrCode />}Simulează sosirea participantului
          </Button>
        </div>
        <div className="mt-6 border-t border-border pt-4">
          <p className="subtle-label mb-2">Ultimele treceri</p>
          <div className="flex flex-wrap gap-2">
            {entries.slice(0, 5).map(e => (
              <span key={e.id} className="pill pill-muted normal-case tracking-normal font-sans text-xs">
                {e.time} · {participants.find(p => p.id === e.participantId)?.name.split(' ')[0]} · {e.direction === 'in' ? 'intrare' : 'ieșire'} · {methodNames[e.method]}
              </span>
            ))}
          </div>
        </div>
      </DemoPanel>
      )}
    </main>
  );
}

const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Poarta reală: cine a intrat sau a fost refuzat (cameră + NFC) și cine este acum înăuntru. */
function RealGatePanel() {
  const { data, refresh } = useGateLog();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const exit = async (id: number) => {
    setBusyId(id);
    const r = await markExit(id);
    setBusyId(null);
    setNote(r.ok ? `Ieșire înregistrată: ${r.name}.${r.face_deleted ? ' Fața a fost ștearsă de pe poartă; la următoarea intrare apropie cardul.' : ''}` : r.error || 'Eroare.');
    refresh();
  };
  return (
    <DemoPanel live title="Poarta reală · cameră, NFC și cod QR">
      <p className="mb-5 text-sm text-muted-foreground">Intri cu cardul NFC sau cu un cod QR arătat camerei 3D. <Link to="/qr" className="font-semibold text-foreground underline underline-offset-4">Generează un cod QR</Link></p>
      {!data ? (
        <p className="text-sm text-muted-foreground">Poarta nu răspunde. Pornește FacePass pe dispozitiv.</p>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <p className="subtle-label mb-3">Ultimele treceri, live</p>
            {data.log.length === 0 ? <p className="text-sm text-muted-foreground">Nicio trecere încă. Apropie-te de poartă.</p> : (
              <ul className="divide-y divide-border">
                {data.log.slice(0, 12).map(d => (
                  <li key={d.id} className="flex items-center gap-3 py-3">
                    <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full text-ink', d.exit ? 'bg-muted-foreground' : d.granted ? 'bg-success' : 'bg-destructive')}>
                      {d.exit ? <ArrowUpRight size={16} /> : d.granted ? <Check size={16} /> : <X size={16} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-medium">{d.name}</p>
                      <p className="subtle-label mt-0.5 normal-case tracking-normal">{d.reason} · {d.method}{d.similarity !== null ? ` · scor ${d.similarity.toFixed(2)}` : ''}</p>
                    </div>
                    <span className="num font-mono text-xs text-muted-foreground">{clock(d.ts)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="subtle-label mb-3">Înăuntru acum · {data.inside.length}</p>
            {data.inside.length === 0 ? <p className="text-sm text-muted-foreground">Nimeni nu este înăuntru.</p> : (
              <ul className="divide-y divide-border">
                {data.inside.map(p => (
                  <li key={p.participant_id} className="flex items-center justify-between gap-3 py-3">
                    <span className="flex items-center gap-2 text-[15px]"><span className="status-dot" />{p.name}</span>
                    <Button variant="outline" className="h-9 rounded-full px-4 text-xs" disabled={busyId === p.participant_id} onClick={() => void exit(p.participant_id)}><ArrowUpRight size={14} />Ieșire</Button>
                  </li>
                ))}
              </ul>
            )}
            {note && <p className="mt-4 text-sm text-muted-foreground" role="status">{note}</p>}
            <p className="mt-6 text-xs leading-5 text-muted-foreground">Decizia se ia pe poartă: fața (cu verificare 3D anti-poză) sau cardul NFC. La ieșire, poarta uită fața persoanei.</p>
          </div>
        </div>
      )}
    </DemoPanel>
  );
}
