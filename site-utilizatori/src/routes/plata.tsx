import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { Plus, Minus, RotateCcw, ScanFace, QrCode, Check, X, Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CameraPanel, Clock, DemoPanel, DeviceFrame, ParticipantSelect } from '@/components/facepass/shared';
import { useFacePass } from '@/features/facepass/store';
import { identify, methodNames, money, type Method } from '@/features/facepass/simulation';
import { useLiveBalance } from '@/features/facepass/use-live-balance';
import { payFromBalance, WalletError } from '@/features/facepass/wallet-service';
import { firestoreErrorText } from '@/lib/firebase';
import { cn } from '@/lib/utils';
import { faceErrorText, faceServiceEnabled, gateOnlyParticipant, holdGate, identifyFace, identifyQr } from '@/features/facepass/face-client';
import { products } from '@/features/facepass/products';


export const Route = createFileRoute('/plata')({
  head: () => ({ meta: [{ title: 'Plată la bar — FacePass' }, { name: 'description', content: 'Terminalul vânzătorului și ecranul clientului FacePass, în timp real. Plata se face doar după Accept.' }, { property: 'og:title', content: 'Plată la bar — FacePass' }, { property: 'og:description', content: 'Un gest. O plată confirmată. Înapoi la festival.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary_large_image' }] }),
  component: Payment,
});

type Step = 'cart' | 'identify' | 'scanning' | 'confirm' | 'done' | 'failed';

const STATION_ID = 'bar-central';
const STATION_NAME = 'Bar Central';

function Payment() {
  const { participants, pay, cloudId, upsertParticipant } = useFacePass();
  const [id, setId] = useState('ana');
  const [method, setMethod] = useState<Method>('face');
  const [quantities, setQuantities] = useState([0, 0, 0]);
  const [step, setStep] = useState<Step>('cart');
  const [message, setMessage] = useState('');
  const [receipt, setReceipt] = useState('');
  const [paying, setPaying] = useState(false);
  const [paidBalance, setPaidBalance] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  // camera rezervată pentru bar cât clientul se identifică (poarta nu pornește sesiuni între timp)
  useEffect(() => { if (step === 'identify' || step === 'scanning') void holdGate(60); else void holdGate(0); }, [step]);
  const liveBalance = useLiveBalance(id);
  const participant = participants.find(p => p.id === id);
  if (!participant) return null;
  const isCloud = id === cloudId;
  const balance = liveBalance ?? participant.balance;

  const total = products.reduce((sum, p, i) => sum + p.price * (quantities[i] ?? 0), 0);
  const items = products.map((p, i) => ({ ...p, qty: quantities[i] ?? 0 })).filter(p => p.qty > 0);
  const firstName = participant.name.split(' ')[0];
  const editable = step === 'cart';

  const setQty = (index: number, delta: number) => setQuantities(q => q.map((n, i) => (i === index ? Math.max(0, n + delta) : n)));
  const reset = () => { setStep('cart'); setQuantities([0, 0, 0]); setMessage(''); setPaidBalance(null); };
  const identifyCustomer = () => {
    setStep('scanning');
    if (method === 'face' && faceServiceEnabled) {
      // Camera reală: identifică clientul, apoi fluxul Accept → payFromBalance rămâne neschimbat.
      void identifyFace('payment', STATION_ID).then(r => {
        if (r.status !== 'MATCH') { setMessage(faceErrorText(r.status)); setStep('failed'); return; }
        if (!r.uid) { setMessage(faceErrorText('NO_MATCH')); setStep('failed'); return; }
        if (!participants.some(p => p.id === r.uid)) upsertParticipant(gateOnlyParticipant(r.uid, r.name ?? 'Participant'));
        setId(r.uid); setStep('confirm');
      });
      return;
    }
    if (method === 'qr' && faceServiceEnabled) {
      // Cod QR real citit de camera 3D (nu simulare): clientul arată biletul, apoi acceptă plata.
      void identifyQr('payment', STATION_ID).then(r => {
        if (r.status !== 'MATCH' || !r.uid) { setMessage(faceErrorText(r.status === 'MATCH' ? 'NO_MATCH' : r.status)); setStep('failed'); return; }
        if (!participants.some(p => p.id === r.uid)) upsertParticipant(gateOnlyParticipant(r.uid, r.name ?? 'Participant'));
        setId(r.uid); setStep('confirm');
      });
      return;
    }
    timer.current = setTimeout(() => {
      const issue = identify(participant, method);
      if (issue) { setMessage(issue); setStep('failed'); } else setStep('confirm');
    }, 1200);
  };
  const accept = async () => {
    if (!isCloud) {
      // Demo participant: local simulation rules.
      const issue = pay(id, method, total);
      if (issue) { setMessage(issue); setStep('failed'); return; }
      setPaidBalance(participant.balance - total);
      setReceipt(`FP-${Date.now().toString().slice(-7)}`);
      setStep('done');
      return;
    }
    // Firebase account: atomic debit + ledger entry (rejections are saved as REJECTED).
    setPaying(true);
    try {
      const result = await payFromBalance(id, total, method, STATION_ID, STATION_NAME);
      setPaidBalance(result.balanceAfter);
      setReceipt(result.transactionId);
      setStep('done');
    } catch (err) {
      setMessage(err instanceof WalletError ? err.message : firestoreErrorText(err));
      setStep('failed');
    } finally {
      setPaying(false);
    }
  };
  const cancel = () => { setMessage('Plata a fost anulată de client. Nu s-a scăzut nimic din sold.'); setStep('failed'); };

  return (
    <main className="site-width workspace">
      <div className="mb-8">
        <p className="eyebrow mb-3">Punct de vânzare · Bar Central</p>
        <h1 className="font-display text-3xl font-black uppercase tracking-tight sm:text-4xl">Ce se vede la bar, în timp real</h1>
      </div>

      <div className="grid items-start gap-10 xl:grid-cols-[1.35fr_1fr]">
        {/* Merchant POS */}
        <DeviceFrame label="Terminal vânzător · orientat spre barman" screenClassName="min-h-[620px]">
          <div className="screen-bar"><span>Bar Central · Terminal 03</span><span className="pill pill-muted">Vânzător</span><Clock /></div>
          <div className="grid flex-1 gap-0 md:grid-cols-[1fr_300px]">
            <div className="grid content-start gap-3 p-5 sm:grid-cols-2">
              {products.map((p, i) => {
                const qty = quantities[i] ?? 0;
                return (
                  <button key={p.name} type="button" disabled={!editable} onClick={() => setQty(i, 1)} className={cn('relative flex h-36 flex-col justify-between rounded-2xl border p-4 text-left transition active:scale-[0.98] disabled:opacity-40', qty ? 'border-primary bg-accent' : 'border-border bg-card hover:border-[#3a3a3a]')}>
                    <p.Icon size={22} strokeWidth={1.4} />
                    <span><span className="block text-[15px] font-medium">{p.name}</span><span className="subtle-label">{p.detail} · {p.price} lei</span></span>
                    {qty > 0 && <span className="num absolute right-3 top-3 grid size-7 place-items-center rounded-full bg-primary font-mono text-sm font-semibold text-ink">{qty}</span>}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-col border-t border-[#161616] p-5 md:border-l md:border-t-0">
              <p className="eyebrow mb-3">Comandă</p>
              {items.length === 0 ? <p className="py-6 text-sm text-muted-foreground">Atinge produsele pentru a le adăuga.</p> : (
                <ul className="divide-y divide-border">
                  {items.map(p => {
                    const index = products.findIndex(x => x.name === p.name);
                    return (
                      <li key={p.name} className="flex items-center gap-2 py-2.5 text-sm">
                        <span className="flex-1">{p.name}</span>
                        {editable && <button type="button" className="qty-btn size-7" aria-label={`Scade ${p.name}`} onClick={() => setQty(index, -1)}><Minus size={12} /></button>}
                        <span className="num w-5 text-center font-mono">{p.qty}</span>
                        {editable && <button type="button" className="qty-btn size-7" aria-label={`Adaugă ${p.name}`} onClick={() => setQty(index, 1)}><Plus size={12} /></button>}
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="mt-auto border-t border-border pt-4">
                <div className="mb-4 flex items-end justify-between"><span className="eyebrow">Total</span><span className="num font-display text-4xl font-extrabold">{money(total)} <span className="text-lg text-muted-foreground">lei</span></span></div>
                {step === 'cart' && (
                  <div className="flex gap-2">
                    <Button variant="outline" className="h-12 rounded-full" disabled={!items.length} onClick={() => setQuantities([0, 0, 0])} aria-label="Golește comanda"><Trash2 /></Button>
                    <Button className="h-12 flex-1 rounded-full text-[15px] font-semibold" disabled={total === 0} onClick={() => { if (faceServiceEnabled) identifyCustomer(); else setStep('identify'); }}>Cere plata</Button>
                  </div>
                )}
                {(step === 'identify' || step === 'scanning') && <p className="flex items-center gap-2 rounded-2xl border border-border p-3.5 text-sm"><Loader2 size={16} className="animate-spin" />Clientul se identifică…</p>}
                {step === 'confirm' && <p className="flex items-center gap-2 rounded-2xl border border-border p-3.5 text-sm"><Loader2 size={16} className="animate-spin" />{paying ? 'Se procesează plata…' : `${firstName} vede suma. Aștept Accept.`}</p>}
                {step === 'done' && (
                  <>
                    <p className="mb-3 rounded-2xl bg-success p-3.5 text-sm font-semibold text-ink">Plată aprobată · {receipt}<span className="mt-1 block font-normal">Sold rămas: {money(paidBalance ?? balance)} lei</span></p>
                    <Button className="h-12 w-full rounded-full text-[15px] font-semibold" onClick={reset}><RotateCcw />Comandă nouă</Button>
                  </>
                )}
                {step === 'failed' && (
                  <>
                    <p className="mb-3 rounded-2xl bg-destructive/15 p-3.5 text-sm text-destructive">{message}</p>
                    <Button variant="outline" className="h-12 w-full rounded-full" onClick={() => { setStep('cart'); setMessage(''); }}><RotateCcw />Înapoi la comandă</Button>
                  </>
                )}
              </div>
            </div>
          </div>
        </DeviceFrame>

        {/* Customer-facing display */}
        <DeviceFrame className="mx-auto w-full max-w-[460px]" stand label="Ecran client · cu cameră, orientat spre cumpărător" screenClassName="min-h-[660px]">
          <div className="screen-bar"><span className="flex items-center gap-2"><span className="status-dot" />FacePass</span><span>Bar Central</span></div>
          <div className="relative flex flex-1 flex-col p-7">
            {step === 'cart' && (items.length === 0 ? (
              <div className="m-auto text-center">
                <p className="eyebrow mb-4">Bine ai venit</p>
                <h2 className="display text-[46px]">Bar<br />Central</h2>
                <p className="mt-4 text-muted-foreground">Comanda ta apare aici.</p>
              </div>
            ) : (
              <>
                <p className="eyebrow">Comanda ta · se actualizează live</p>
                <ul className="mt-5 divide-y divide-border">
                  {items.map(p => <li key={p.name} className="flex justify-between py-3 text-[17px]"><span>{p.qty} × {p.name}</span><span className="num font-mono text-muted-foreground">{money(p.qty * p.price)} lei</span></li>)}
                </ul>
                <div className="mt-auto">
                  <p className="eyebrow">Total</p>
                  <p className="num display mt-2 text-[72px] normal-case">{money(total)} lei</p>
                </div>
              </>
            ))}

            {(step === 'identify' || step === 'scanning') && (
              <>
                <h2 className="display text-[40px]">{method === 'face' ? <>Privește<br />camera</> : <>Scanează<br />codul QR</>}</h2>
                <p className="mt-2 text-muted-foreground">pentru a plăti <span className="num font-mono text-foreground">{money(total)} lei</span></p>
                <div className="method-picker mt-6" role="group" aria-label="Metodă de plată">
                  {(['face', 'qr'] as const).map(m => (
                    <button key={m} type="button" aria-pressed={method === m} disabled={step === 'scanning'} onClick={() => setMethod(m)}>{m === 'face' ? <ScanFace size={16} /> : <QrCode size={16} />}{methodNames[m]}</button>
                  ))}
                </div>
                <CameraPanel method={method} scanning={step === 'scanning'} idle={step !== 'scanning'} />
                {faceServiceEnabled && method === 'face' && (
                  <Button className="mt-5 h-14 w-full rounded-full text-[15px] font-semibold" disabled={step === 'scanning'} onClick={identifyCustomer}>
                    <ScanFace />{step === 'scanning' ? 'Se verifică…' : 'Identifică-mă'}
                  </Button>
                )}
                <p className="mt-auto pt-5 text-center text-xs text-muted-foreground">Identificarea nu plătește singură. Urmează confirmarea ta.</p>
              </>
            )}

            {step === 'confirm' && (
              <>
                <p className="text-lg text-muted-foreground">{participant.name}</p>
                <p className="num display mt-2 text-[76px] normal-case">{money(total)} lei</p>
                <div className="mt-3 space-y-1 text-[15px] text-muted-foreground">
                  <p>Sold disponibil <span className="num font-mono text-foreground">{money(balance)} lei</span>{isCloud && <span className="ml-2 inline-flex items-center gap-1.5 text-xs"><span className="status-dot" />live</span>}</p>
                  <p>După plată <span className={cn('num font-mono', balance - total < 0 ? 'text-destructive' : 'text-foreground')}>{money(balance - total)} lei</span></p>
                </div>
                <ul className="mt-5 divide-y divide-border border-y border-border">
                  {items.map(p => <li key={p.name} className="flex justify-between py-2.5 text-[15px]"><span>{p.qty} × {p.name}</span><span className="num font-mono text-muted-foreground">{money(p.qty * p.price)} lei</span></li>)}
                </ul>
                <div className="mt-auto grid grid-cols-[1fr_1.6fr] gap-3 pt-6">
                  <Button variant="outline" className="h-16 rounded-full text-[15px]" disabled={paying} onClick={cancel}><X />Anulează</Button>
                  <Button className="h-16 rounded-full bg-success text-[17px] font-semibold text-ink hover:bg-success/90" disabled={paying} onClick={() => void accept()}>{paying ? <Loader2 className="animate-spin" /> : <Check />}Accept</Button>
                </div>
                <p className="mt-3 text-center text-xs text-muted-foreground">Nimic nu se scade până nu apeși Accept.</p>
              </>
            )}

            {step === 'done' && (
              <div className="screen-result bg-success">
                <div className="mb-6 flex size-16 items-center justify-center rounded-full bg-ink text-inverse"><Check size={32} /></div>
                <p className="font-mono text-xs font-semibold uppercase tracking-[0.16em]">Plată confirmată</p>
                <p className="num display mt-3 text-[64px] normal-case">{money(total)} lei</p>
                <p className="mt-4 text-xl font-medium">Sold nou {money(paidBalance ?? balance)} lei</p>
                <p className="mt-1">Mulțumim, {firstName}!</p>
              </div>
            )}

            {step === 'failed' && (
              <div className="screen-result bg-destructive">
                <div className="mb-6 flex size-16 items-center justify-center rounded-full bg-ink text-inverse"><X size={32} /></div>
                <p className="font-mono text-xs font-semibold uppercase tracking-[0.16em]">Plata nu a fost efectuată</p>
                <p className="mt-4 text-2xl font-semibold leading-snug">{message}</p>
                <p className="mt-3 text-[15px]">Sold disponibil: {money(balance)} lei · nimic nu a fost scăzut.</p>
              </div>
            )}
          </div>
        </DeviceFrame>
      </div>

      {!faceServiceEnabled && <DemoPanel title="Cine cumpără">
        <div className="grid gap-5 md:grid-cols-[1fr_auto] md:items-end">
          <ParticipantSelect value={id} onChange={v => { setId(v); if (step !== 'cart') reset(); }} />
          <Button className="h-12 rounded-full px-6 text-[15px] font-medium" disabled={step !== 'identify'} onClick={identifyCustomer}>
            {method === 'face' ? <ScanFace /> : <QrCode />}Simulează identificarea clientului
          </Button>
        </div>
        <p className="mt-4 text-sm text-muted-foreground">Pași: barmanul atinge produsele → clientul vede comanda live → „Cere plata” → clientul se identifică → clientul apasă Accept pe ecranul lui.</p>
      </DemoPanel>}
    </main>
  );
}
