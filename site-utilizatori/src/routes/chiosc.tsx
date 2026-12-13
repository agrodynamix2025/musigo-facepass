import { createFileRoute } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScanFace, QrCode, LockKeyhole, Lock, LogOut, ArrowDownLeft, ArrowUpRight, X, Check, CameraOff, ChevronLeft, Plus, Minus, Loader2, ShoppingBag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { CameraPanel, Clock, DemoPanel, DeviceFrame, Logo, ParticipantSelect } from '@/components/facepass/shared';
import { useFacePass } from '@/features/facepass/store';
import { canBlockBracelet, identify, KIOSK_TIMEOUT_MS, methodNames, money, paymentMethodNames, type Method } from '@/features/facepass/simulation';
import { useLiveBalance } from '@/features/facepass/use-live-balance';
import { rejectionLabel } from '@/components/facepass/history';
import { cn } from '@/lib/utils';
import { blockCard, unblockCard, faceErrorText, type IdentifyResult, faceServiceEnabled, gateOnlyParticipant, holdGate, identifyFace, identifyQr, useGateLog } from '@/features/facepass/face-client';
import { products } from '@/features/facepass/products';
import { payFromBalance, WalletError } from '@/features/facepass/wallet-service';
import { firestoreErrorText } from '@/lib/firebase';

const KIOSK_STATION = 'chiosc-1';
type BuyStep = 'none' | 'cart' | 'scanning' | 'confirm' | 'paying' | 'done' | 'failed';

export const Route = createFileRoute('/chiosc')({
  head: () => ({ meta: [{ title: 'Chioșc FacePass' }, { name: 'description', content: 'Ecranul chioșcurilor FacePass din festival: sold, istoric și blocarea brățării.' }, { property: 'og:title', content: 'Chioșc FacePass' }, { property: 'og:description', content: 'Contul tău de festival, sub control.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary_large_image' }] }),
  component: Kiosk,
});

type Phase = 'idle' | 'identify' | 'account';
const COUNTDOWN_FROM = 15;

function Kiosk() {
  const { participants, transactions, entries, update, cloudId, upsertParticipant, pay } = useFacePass();
  const [buyStep, setBuyStep] = useState<BuyStep>('none');
  const [cart, setCart] = useState([0, 0, 0]);
  const [buyMsg, setBuyMsg] = useState('');
  const [buyBalance, setBuyBalance] = useState<number | null>(null);
  const [id, setId] = useState('ana');
  const [phase, setPhase] = useState<Phase>('idle');
  const [method, setMethod] = useState<Method>('face');
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'tx' | 'entries'>('tx');
  const [blockStep, setBlockStep] = useState<'none' | 'confirm' | 'done'>('none');
  const [unblockStep, setUnblockStep] = useState<'none' | 'confirm' | 'done'>('none');
  const [confirmed, setConfirmed] = useState(false);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [reason, setReason] = useState<'lost' | 'stolen'>('lost');
  const [blockedReason, setBlockedReason] = useState<'lost' | 'stolen' | null>(null);
  const [seconds, setSeconds] = useState(KIOSK_TIMEOUT_MS / 1000);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const liveBalance = useLiveBalance(id);
  const participant = participants.find(p => p.id === id);

  const endSession = useCallback(() => {
    setBuyStep('none'); setUnblockStep('none');
    setPhase('idle'); setBlockStep('none'); setPin(''); setConfirmed(false); setError(''); setPinError(''); setMethod('face'); setScanning(false);
  }, []);

  useEffect(() => {
    if (phase !== 'account') return;
    let last = Date.now();
    setSeconds(KIOSK_TIMEOUT_MS / 1000);
    const activity = () => { last = Date.now(); setSeconds(KIOSK_TIMEOUT_MS / 1000); };
    window.addEventListener('pointerdown', activity);
    window.addEventListener('keydown', activity);
    const t = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((KIOSK_TIMEOUT_MS - (Date.now() - last)) / 1000));
      setSeconds(remaining);
      if (remaining === 0) endSession();
    }, 1000);
    return () => { clearInterval(t); window.removeEventListener('pointerdown', activity); window.removeEventListener('keydown', activity); };
  }, [phase, endSession]);

  // poarta reală: intrările/ieșirile și starea „înăuntru” vin din jurnalul porții (cameră + NFC)
  const gateLog = useGateLog(3000).data;
  // camera rezervată pentru chioșc cât participantul se identifică (poarta nu pornește sesiuni între timp)
  useEffect(() => { void holdGate(phase === 'identify' ? 90 : 0); }, [phase]);

  if (!participant) return null;

  const total = products.reduce((sum, p, i) => sum + p.price * (cart[i] ?? 0), 0);
  const setCartQty = (index: number, delta: number) => setCart(q => q.map((n, i) => (i === index ? Math.max(0, n + delta) : n)));
  const startFacePay = () => {
    setBuyMsg('');
    setBuyStep('scanning');
    void identifyFace('payment', KIOSK_STATION).then(r => {
      if (r.status !== 'MATCH') { setBuyMsg(faceErrorText(r.status)); setBuyStep('failed'); return; }
      if (r.uid !== id) { setBuyMsg('Fața nu corespunde contului deschis pe chioșc. Plata a fost oprită.'); setBuyStep('failed'); return; }
      setBuyStep('confirm');
    });
  };
  const acceptFacePay = async () => {
    if (id !== cloudId) {
      const issue = pay(id, 'face', total);
      if (issue) { setBuyMsg(issue); setBuyStep('failed'); return; }
      setBuyBalance(Math.round((participant.balance - total) * 100) / 100);
      setBuyStep('done');
      return;
    }
    setBuyStep('paying');
    try {
      const result = await payFromBalance(id, total, 'face', KIOSK_STATION, 'Chioșc FacePass');
      setBuyBalance(result.balanceAfter);
      setBuyStep('done');
    } catch (err) {
      setBuyMsg(err instanceof WalletError ? err.message : firestoreErrorText(err));
      setBuyStep('failed');
    }
  };

  const openAccount = (uid: string, r: IdentifyResult, blocked: boolean) => {
    // cunoscut doar de poartă (fără cont pe site): cont local de chioșc
    if (!participants.some(p => p.id === uid)) upsertParticipant(gateOnlyParticipant(uid, r.name ?? 'Participant', { ...r, card_blocked: blocked }));
    else update(uid, { inside: !!r.inside, ...(r.card ? { braceletId: r.card } : {}), braceletBlocked: blocked });
    setId(uid); setTab('tx'); setPhase('account');
  };

  const runIdentify = () => {
    setError('');
    setScanning(true);
    if (method === 'face' && faceServiceEnabled) {
      // Camera reală (poarta FacePass): identificare 1:N cu liveness 3D, apoi deschide contul găsit.
      void identifyFace('kiosk', 'chiosc-1').then(r => {
        setScanning(false);
        if (r.status !== 'MATCH') { setError(faceErrorText(r.status)); return; }
        if (!r.uid) { setError(faceErrorText('NO_MATCH')); return; }
        const uid = r.uid;
        // cardul NFC se folosește doar la poarta de intrare; la chioșc identificarea e doar cu fața
        openAccount(uid, r, !!r.card_blocked);
      });
      return;
    }
    if (method === 'qr' && faceServiceEnabled) {
      // Cod QR real: camera 3D citește biletul arătat DUPĂ apăsarea butonului, apoi se deschide contul lui.
      void identifyQr('kiosk', 'chiosc-1').then(r => {
        setScanning(false);
        if (r.status !== 'MATCH' || !r.uid) { setError(faceErrorText(r.status === 'MATCH' ? 'NO_MATCH' : r.status)); return; }
        openAccount(r.uid, r, !!r.card_blocked);
      });
      return;
    }
    timer.current = setTimeout(() => {
      setScanning(false);
      const issue = identify(participant, method);
      if (issue) setError(issue);
      else { setTab('tx'); setPhase('account'); }
    }, 1200);
  };

  const myTx = transactions.filter(t => t.participantId === id);
  const gateEntries = (gateLog?.log ?? []).filter(d => d.uid === id && (d.granted || d.exit));
  const myEntries = faceServiceEnabled && gateLog
    ? gateEntries.map(d => ({ id: `G-${d.id}`, participantId: id, gate: d.exit ? 'Ieșire marcată' : `Poarta A · ${d.method}`, time: new Date(d.ts * 1000).toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' }), direction: d.exit ? 'out' as const : 'in' as const, method: 'face' as const }))
    : entries.filter(e => e.participantId === id);
  const isInside = faceServiceEnabled && gateLog ? gateLog.inside.some(p => p.uid === id) : participant.inside;

  return (
    <main className="site-width workspace">
      <div className="mb-8">
        <p className="eyebrow mb-3">Chioșc self-service · amplasat în festival</p>
        <h1 className="font-display text-3xl font-black uppercase tracking-tight sm:text-4xl">Ce vede participantul la chioșc</h1>
      </div>

      <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,560px)_1fr]">
        <DeviceFrame stand label="Chioșc FacePass · ecran tactil 32″ vertical" screenClassName="min-h-[860px]">
          {phase === 'idle' && (
            <button type="button" onClick={() => setPhase('identify')} className="flex flex-1 flex-col items-center justify-between p-10 text-center" aria-label="Start">
              <Logo light />
              <div className="flex flex-col items-center gap-10">
                <span className="start-ring">Start</span>
                <p className="text-lg text-muted-foreground">Atinge pentru contul tău</p>
              </div>
              <span className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.12em] text-muted-foreground"><CameraOff size={13} /> Camera este oprită</span>
            </button>
          )}

          {phase === 'identify' && (
            <div className="flex flex-1 flex-col">
              <div className="screen-bar">
                <button type="button" onClick={endSession} className="flex items-center gap-1.5 hover:text-foreground"><ChevronLeft size={14} />Renunță</button>
                <span>Identificare</span>
                <Clock />
              </div>
              <div className="flex flex-1 flex-col p-8">
                <h2 className="display text-[44px]">{method === 'face' ? <>Privește<br />camera</> : <>Scanează<br />codul QR</>}</h2>
                <div className="method-picker mt-8" role="group" aria-label="Metodă">
                  {(['face', 'qr'] as const).map(m => (
                    <button key={m} type="button" aria-pressed={method === m} onClick={() => { setMethod(m); setError(''); }}>
                      {m === 'face' ? <ScanFace size={16} /> : <QrCode size={16} />}{methodNames[m]}
                    </button>
                  ))}
                </div>
                <CameraPanel method={method} scanning={scanning} idle={!scanning} />
                {error && <p className="mt-5 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-[15px]" role="alert">{error}</p>}
                <Button className="mt-auto h-16 rounded-full text-lg font-semibold" disabled={scanning} onClick={runIdentify}>
                  {scanning ? (method === 'qr' ? 'Arată codul QR camerei…' : 'Se verifică…') : (method === 'qr' ? 'Scanează codul meu' : 'Identifică-mă')}
                </Button>
                <p className="mt-4 text-center text-xs text-muted-foreground">Camera pornește doar acum și nu salvează imagini.</p>
              </div>
            </div>
          )}

          {phase === 'account' && (
            <div className="relative flex flex-1 flex-col">
              <div className="countdown-bar" style={{ width: `${(seconds / (KIOSK_TIMEOUT_MS / 1000)) * 100}%` }} />
              <div className="screen-bar">
                <span>Contul tău</span>
                <span className={cn(seconds <= COUNTDOWN_FROM && 'text-primary')}>Închidere în {seconds}s</span>
                <Clock />
              </div>
              <div className="flex flex-1 flex-col p-7">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="display text-[48px] normal-case">Bună, {participant.name.split(' ')[0]}!</h2>
                    <p className="mt-2 text-sm text-muted-foreground">Identificat prin {methodNames[method].toLowerCase()}</p>
                    <span className={cn('pill mt-3', isInside ? 'pill-ok' : 'pill-muted')}>{isInside ? <><ArrowDownLeft size={12} />Ești în festival</> : <><ArrowUpRight size={12} />Nu ești înăuntru</>}</span>
                  </div>
                  <Button variant="outline" className="h-11 rounded-full px-4" onClick={endSession}><LogOut />Ieși</Button>
                </div>

                <div className="mt-6 rounded-3xl bg-secondary p-6">
                  <p className="eyebrow flex items-center justify-between">Sold disponibil{id === cloudId && <span className="flex items-center gap-1.5 normal-case tracking-normal"><span className="status-dot" />live</span>}</p>
                  <p className="num mt-2 font-display text-6xl font-extrabold tracking-tight">{money(liveBalance ?? participant.balance)} <span className="text-2xl text-muted-foreground">lei</span></p>
                </div>

                <div className="mt-6 flex gap-2">
                  {([['tx', 'Tranzacții'], ['entries', 'Intrări și ieșiri']] as const).map(([k, l]) => (
                    <button key={k} type="button" onClick={() => setTab(k)} className={cn('h-11 flex-1 rounded-full border text-[15px]', tab === k ? 'border-foreground bg-foreground text-white' : 'border-border text-muted-foreground')}>{l}</button>
                  ))}
                </div>
                <ul className="mt-3 divide-y divide-border">
                  {tab === 'tx' && (myTx.length ? myTx.slice(0, 4).map(t => (
                    <li key={t.id} className="flex items-center justify-between py-3.5">
                      <div>
                        <p className="text-[15px] font-medium">{t.merchant}</p>
                        <p className="subtle-label mt-0.5">{t.day ? `${t.day} · ` : ''}{t.time} · {paymentMethodNames[t.method]}{t.status === 'REJECTED' && <span className="text-destructive"> · respinsă: {rejectionLabel(t.reason)}</span>}</p>
                      </div>
                      <span className={cn('num font-mono', t.type === 'TOP_UP' && 'text-success', t.status === 'REJECTED' && 'text-muted-foreground line-through')}>{t.type === 'TOP_UP' ? '+' : '−'}{money(t.amount)} lei</span>
                    </li>
                  )) : <li className="py-6 text-center text-muted-foreground">Nicio tranzacție încă.</li>)}
                  {tab === 'entries' && (myEntries.length ? myEntries.slice(0, 4).map(e => (
                    <li key={e.id} className="flex items-center justify-between py-3.5">
                      <span className="flex items-center gap-2.5 text-[15px]">{e.direction === 'in' ? <ArrowDownLeft size={16} className="text-primary" /> : <ArrowUpRight size={16} className="text-muted-foreground" />}{e.direction === 'in' ? 'Intrare' : 'Ieșire'} · {e.gate}</span>
                      <span className="num font-mono text-sm text-muted-foreground">{e.time}</span>
                    </li>
                  )) : <li className="py-6 text-center text-muted-foreground">Nicio trecere încă.</li>)}
                </ul>

                {faceServiceEnabled && method === 'face' && (
                  <Button className="mt-6 h-14 w-full rounded-full text-[15px] font-semibold" onClick={() => { setCart([0, 0, 0]); setBuyMsg(''); setBuyBalance(null); setBuyStep('cart'); }}><ShoppingBag />Cumpără cu fața</Button>
                )}

                <div className="mt-auto rounded-3xl border border-border p-5">
                  <div className="flex items-center gap-4">
                    <span className="product-icon"><Lock size={20} /></span>
                    <div className="flex-1">
                      <p className="font-semibold">{participant.braceletId === undefined ? 'Brățara NFC-83921' : participant.braceletId ? `Card NFC ${participant.braceletId}` : 'Card NFC'}</p>
                      <p className="text-sm text-muted-foreground">{participant.braceletBlocked ? `Blocată${blockedReason ? ` · ${blockedReason === 'lost' ? 'pierdută' : 'furată'}` : ''} · respinsă la intrare și plată` : 'Activă'}</p>
                    </div>
                    {participant.braceletBlocked && <span className="pill pill-bad">Blocată</span>}
                  </div>
                  {!participant.braceletBlocked && (
                    <>
                      <div className="mt-4 rounded-2xl bg-secondary p-4 text-sm leading-6">
                        <p className="font-semibold">Când ar trebui să o blochezi?</p>
                        <ul className="mt-1.5 space-y-1 text-muted-foreground">
                          <li>• Ai <span className="text-foreground">pierdut-o</span> și nu știi unde e.</li>
                          <li>• Crezi că ți-a fost <span className="text-foreground">furată</span> sau că o folosește altcineva.</li>
                          <li>• Vezi în istoric o plată sau o intrare pe care nu ai făcut-o.</li>
                        </ul>
                        <p className="mt-2 text-muted-foreground">Soldul rămâne al tău și intri în continuare cu codul QR sau cu fața.</p>
                      </div>
                      <Button variant="destructive" className="mt-4 h-12 w-full rounded-full text-[15px] font-semibold text-ink" onClick={() => { setPin(''); setPinError(''); setConfirmed(false); setReason('lost'); setBlockStep('confirm'); }}><LockKeyhole />Blochează brățara</Button>
                    </>
                  )}
                  {participant.braceletBlocked && (
                    <Button className="mt-4 h-12 w-full rounded-full text-[15px] font-semibold" onClick={() => { setPin(''); setPinError(''); setConfirmed(false); setUnblockStep('confirm'); }}><Lock />Deblochează cardul</Button>
                  )}
                </div>
              </div>

              {unblockStep !== 'none' && (
                <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/70">
                  <div className="rounded-t-[28px] border-t border-border bg-card p-7">
                    {unblockStep === 'confirm' ? (
                      <>
                        <div className="flex items-center justify-between"><Lock className="text-primary" size={26} /><button type="button" onClick={() => setUnblockStep('none')} aria-label="Închide" className="rounded-full p-2 text-muted-foreground hover:text-foreground"><X size={18} /></button></div>
                        <h3 className="display mt-3 text-[34px]">Deblochezi cardul?</h3>
                        <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">Fă asta doar dacă ai cardul la tine. După deblocare, cardul merge din nou la poarta de intrare.</p>
                        <label className="mt-5 flex items-start gap-3 text-[15px]"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} className="mt-1 size-5 accent-[var(--primary)]" />Confirm că am cardul și vreau să-l deblochez.</label>
                        <p className="form-label mb-3 mt-6">Cod de siguranță</p>
                        <InputOTP maxLength={4} value={pin} onChange={v => { setPin(v); setPinError(''); }} inputMode="numeric" pattern="^[0-9]*$" aria-label="Cod de siguranță din 4 cifre">
                          <InputOTPGroup className="gap-3">
                            {[0, 1, 2, 3].map(i => <InputOTPSlot key={i} index={i} className="h-16 w-16 rounded-2xl border border-border text-2xl font-semibold first:rounded-2xl last:rounded-2xl" />)}
                          </InputOTPGroup>
                        </InputOTP>
                        <p className="mt-3 text-xs text-muted-foreground">Cod demo <span className="font-mono text-foreground">1234</span></p>
                        {pinError && <p className="mt-3 text-sm text-destructive" role="alert">{pinError}</p>}
                        <Button className="mt-6 h-14 w-full rounded-full text-[15px] font-semibold" onClick={() => {
                          if (!canBlockBracelet(confirmed, pin)) { setPinError('Confirmă acțiunea și introdu codul corect.'); return; }
                          update(id, { braceletBlocked: false }); setBlockedReason(null);
                          if (faceServiceEnabled) void unblockCard(id);
                          setUnblockStep('done');
                        }}>Confirmă deblocarea</Button>
                      </>
                    ) : (
                      <div className="py-4 text-center">
                        <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-success text-ink"><Check size={30} /></span>
                        <h3 className="display mt-5 text-[34px]">Card deblocat</h3>
                        <p className="mt-3 text-[15px] text-muted-foreground">Cardul merge din nou la poarta de intrare.</p>
                        <Button className="mt-6 h-14 w-full rounded-full text-[15px] font-semibold" onClick={() => setUnblockStep('none')}>Am înțeles</Button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {buyStep !== 'none' && (
                <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/70">
                  <div className="rounded-t-[28px] border-t border-border bg-card p-7">
                    <div className="flex items-center justify-between">
                      <ShoppingBag className="text-primary" size={26} />
                      {buyStep !== 'scanning' && buyStep !== 'paying' && <button type="button" onClick={() => setBuyStep('none')} aria-label="Închide" className="rounded-full p-2 text-muted-foreground hover:text-foreground"><X size={18} /></button>}
                    </div>
                    {buyStep === 'cart' && (
                      <>
                        <h3 className="display mt-3 text-[34px]">Cumpără cu fața</h3>
                        <ul className="mt-4 divide-y divide-border">
                          {products.map((p, i) => (
                            <li key={p.name} className="flex items-center gap-3 py-3">
                              <p.Icon size={20} strokeWidth={1.4} />
                              <span className="flex-1"><span className="block text-[15px] font-medium">{p.name}</span><span className="subtle-label">{p.detail} · {p.price} lei</span></span>
                              <button type="button" className="qty-btn size-9" aria-label={`Scade ${p.name}`} onClick={() => setCartQty(i, -1)}><Minus size={14} /></button>
                              <span className="num w-6 text-center font-mono">{cart[i] ?? 0}</span>
                              <button type="button" className="qty-btn size-9" aria-label={`Adaugă ${p.name}`} onClick={() => setCartQty(i, 1)}><Plus size={14} /></button>
                            </li>
                          ))}
                        </ul>
                        <div className="mt-4 flex items-end justify-between"><span className="eyebrow">Total</span><span className="num font-display text-4xl font-extrabold">{money(total)} <span className="text-lg text-muted-foreground">lei</span></span></div>
                        <Button className="mt-5 h-14 w-full rounded-full text-[15px] font-semibold" disabled={total === 0} onClick={startFacePay}><ScanFace />Plătește cu fața</Button>
                      </>
                    )}
                    {buyStep === 'scanning' && (
                      <>
                        <h3 className="display mt-3 text-[30px]">Privește camera</h3>
                        <div className="mt-4"><CameraPanel method="face" scanning /></div>
                        <p className="mt-4 text-center text-sm text-muted-foreground">Verificăm că ești tu ({money(total)} lei). Stai la 50–66 cm.</p>
                      </>
                    )}
                    {buyStep === 'confirm' && (
                      <>
                        <h3 className="display mt-3 text-[34px]">Confirmi plata?</h3>
                        <p className="mt-3 text-[15px] text-muted-foreground">Te-am recunoscut, {participant.name.split(' ')[0]}. Se scad <span className="text-foreground">{money(total)} lei</span> din sold.</p>
                        <div className="mt-6 grid grid-cols-2 gap-3">
                          <Button variant="outline" className="h-14 rounded-full text-[15px]" onClick={() => { setBuyMsg('Plata a fost anulată. Nu s-a scăzut nimic din sold.'); setBuyStep('failed'); }}>Anulează</Button>
                          <Button className="h-14 rounded-full text-[15px] font-semibold" onClick={() => void acceptFacePay()}><Check />Accept</Button>
                        </div>
                      </>
                    )}
                    {buyStep === 'paying' && <p className="mt-6 flex items-center gap-2 text-[15px]"><Loader2 size={18} className="animate-spin" />Se procesează plata…</p>}
                    {buyStep === 'done' && (
                      <div className="py-4 text-center">
                        <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-success text-ink"><Check size={30} /></span>
                        <h3 className="display mt-5 text-[34px]">Plată confirmată</h3>
                        <p className="mt-3 text-[15px] text-muted-foreground">{money(total)} lei plătiți cu fața · sold nou {money(buyBalance ?? participant.balance)} lei</p>
                        <Button className="mt-6 h-14 w-full rounded-full text-[15px] font-semibold" onClick={() => setBuyStep('none')}>Gata</Button>
                      </div>
                    )}
                    {buyStep === 'failed' && (
                      <div className="py-4 text-center">
                        <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-destructive text-ink"><X size={30} /></span>
                        <h3 className="display mt-5 text-[30px]">Plata nu a fost efectuată</h3>
                        <p className="mt-3 text-[15px] text-muted-foreground">{buyMsg}</p>
                        <Button className="mt-6 h-14 w-full rounded-full text-[15px] font-semibold" onClick={() => setBuyStep('cart')}>Încearcă din nou</Button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {blockStep !== 'none' && (
                <div className="absolute inset-0 z-20 flex flex-col justify-end bg-black/70">
                  <div className="rounded-t-[28px] border-t border-border bg-card p-7">
                    {blockStep === 'confirm' ? (
                      <>
                        <div className="flex items-center justify-between"><LockKeyhole className="text-destructive" size={26} /><button type="button" onClick={() => setBlockStep('none')} aria-label="Închide" className="rounded-full p-2 text-muted-foreground hover:text-foreground"><X size={18} /></button></div>
                        <h3 className="display mt-3 text-[34px]">Blochezi brățara?</h3>
                        <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">Nu va mai putea fi folosită la intrare sau la plată. Soldul rămâne în cont, iar codul QR rămâne activ.</p>
                        <p className="form-label mb-3 mt-6">Ce s-a întâmplat?</p>
                        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Motivul blocării">
                          {([['lost', 'Am pierdut-o'], ['stolen', 'Mi-a fost furată']] as const).map(([k, l]) => (
                            <button key={k} type="button" aria-pressed={reason === k} onClick={() => setReason(k)} className={cn('h-12 rounded-2xl border text-[15px]', reason === k ? 'border-foreground bg-foreground text-white' : 'border-border text-muted-foreground')}>{l}</button>
                          ))}
                        </div>
                        <label className="mt-5 flex items-start gap-3 text-[15px]"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} className="mt-1 size-5 accent-[var(--primary)]" />Confirm că doresc blocarea brățării.</label>
                        <p className="form-label mb-3 mt-6">Cod de siguranță</p>
                        <InputOTP maxLength={4} value={pin} onChange={v => { setPin(v); setPinError(''); }} inputMode="numeric" pattern="^[0-9]*$" aria-label="Cod de siguranță din 4 cifre">
                          <InputOTPGroup className="gap-3">
                            {[0, 1, 2, 3].map(i => <InputOTPSlot key={i} index={i} className="h-16 w-16 rounded-2xl border border-border text-2xl font-semibold first:rounded-2xl last:rounded-2xl" />)}
                          </InputOTPGroup>
                        </InputOTP>
                        <p className="mt-3 text-xs text-muted-foreground">Al doilea factor simulat · cod demo <span className="font-mono text-foreground">1234</span></p>
                        {pinError && <p className="mt-3 text-sm text-destructive" role="alert">{pinError}</p>}
                        <Button variant="destructive" className="mt-6 h-14 w-full rounded-full text-[15px] font-semibold text-ink" onClick={() => { if (!canBlockBracelet(confirmed, pin)) setPinError('Confirmă acțiunea și introdu codul corect.'); else { update(id, { braceletBlocked: true }); if (faceServiceEnabled) void blockCard(id); setBlockedReason(reason); setBlockStep('done'); } }}>Confirmă blocarea</Button>
                      </>
                    ) : (
                      <div className="py-4 text-center">
                        <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-success text-ink"><Check size={30} /></span>
                        <h3 className="display mt-5 text-[34px]">Brățară blocată</h3>
                        <p className="mt-3 text-[15px] text-muted-foreground">{blockedReason === 'stolen' ? 'Brățara furată nu mai poate fi folosită de nimeni.' : 'Dacă cineva o găsește, nu o mai poate folosi.'} Tu intri și plătești în continuare cu codul QR sau cu fața.</p>
                        <Button className="mt-6 h-14 w-full rounded-full text-[15px] font-semibold" onClick={() => setBlockStep('none')}>Am înțeles</Button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </DeviceFrame>

        {!faceServiceEnabled && <div className="lg:sticky lg:top-40">
          <DemoPanel title="Cine stă în fața chioșcului">
            <ParticipantSelect value={id} onChange={v => { setId(v); endSession(); }} />
            <ul className="mt-6 space-y-3 text-sm leading-6 text-muted-foreground">
              <li>1 · Ecranul stă gol până atinge cineva <span className="text-foreground">Start</span>. Camera nu procesează nimic înainte.</li>
              <li>2 · Participantul alege fața sau codul QR și se identifică.</li>
              <li>3 · Își vede soldul și istoricul și își poate bloca brățara cu PIN.</li>
              <li>4 · După {KIOSK_TIMEOUT_MS / 1000} s fără activitate, sesiunea se închide singură.</li>
            </ul>
          </DemoPanel>
        </div>}
      </div>
    </main>
  );
}
