import { useEffect, useRef, useState } from 'react';
import { CreditCard, Loader2, Plus, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/facepass/shared';
import { useFacePass } from '@/features/facepass/store';
import { money } from '@/features/facepass/simulation';
import { isWholeAmount, MAX_TOP_UP, TOP_UP_PRESETS, walletMessages } from '@/features/facepass/wallet';
import { topUpBalance, WalletError } from '@/features/facepass/wallet-service';
import { useLiveBalance } from '@/features/facepass/use-live-balance';
import { firestoreErrorText } from '@/lib/firebase';
import { cn } from '@/lib/utils';

const CARD_PROCESSING_MS = 800;

/**
 * "Depozitare fonduri": virtual top-up with a short simulated card payment.
 * Firebase accounts → atomic Firestore transaction + ledger entry; demo accounts → local store.
 */
export function TopUpPanel({ participantId, onDone, compact = false }: { participantId: string; onDone?: (message: string) => void; compact?: boolean }) {
  const { cloudId, topUp } = useFacePass();
  const balance = useLiveBalance(participantId) ?? 0;
  const isCloud = participantId === cloudId;
  const [preset, setPreset] = useState<number | null>(50);
  const [custom, setCustom] = useState('');
  const [phase, setPhase] = useState<'idle' | 'card' | 'saving'>('idle');
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const amount = custom.trim() ? Number(custom) : preset ?? 0;
  const valid = isWholeAmount(amount, MAX_TOP_UP);
  const busy = phase !== 'idle';

  const deposit = () => {
    if (!valid) { setError(walletMessages.INVALID_AMOUNT); return; }
    setError('');
    setPhase('card');
    timer.current = setTimeout(async () => {
      setPhase('saving');
      try {
        let newBalance = balance + amount;
        if (isCloud) newBalance = (await topUpBalance(participantId, amount)).balanceAfter;
        else topUp(participantId, amount);
        setCustom('');
        onDone?.(`Ai depozitat ${money(amount)} lei. Sold nou: ${money(newBalance)} lei.`);
      } catch (err) {
        setError(err instanceof WalletError ? err.message : firestoreErrorText(err));
      } finally {
        setPhase('idle');
      }
    }, CARD_PROCESSING_MS);
  };

  return (
    <section className={cn(!compact && 'tool-panel')} aria-label="Depozitare fonduri">
      {!compact && (
        <div className="tool-header">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Plus size={18} />Depozitare fonduri</h2>
          <span className="pill pill-muted">Top-up virtual</span>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {TOP_UP_PRESETS.map(value => (
          <Button
            key={value}
            type="button"
            variant={!custom && preset === value ? 'default' : 'outline'}
            aria-pressed={!custom && preset === value}
            disabled={busy}
            className="h-14 rounded-2xl font-mono text-base"
            onClick={() => { setPreset(value); setCustom(''); setError(''); }}
          >
            +{value} lei
          </Button>
        ))}
      </div>
      <label className="form-label mt-5">
        Altă sumă (lei întregi, max. {MAX_TOP_UP})
        <input className="field font-mono" inputMode="numeric" placeholder="ex. 75" value={custom} disabled={busy} onChange={e => { setCustom(e.target.value.replace(/[^0-9]/g, '').slice(0, 4)); setError(''); }} />
      </label>
      <div className="mt-5 divide-y divide-border rounded-2xl border border-border px-4 text-sm">
        <div className="flex justify-between py-3"><span className="text-muted-foreground">Sold actual</span><span className="num font-mono">{money(balance)} lei</span></div>
        <div className="flex justify-between py-3"><span className="text-muted-foreground">După depozitare</span><span className="num font-mono font-semibold">{valid ? `${money(balance + amount)} lei` : '—'}</span></div>
      </div>
      {phase !== 'idle' && (
        <div className="mt-5 flex items-center gap-3 rounded-2xl border border-primary/40 bg-accent p-4 text-sm" role="status">
          <CreditCard size={20} className="text-primary" />
          <span className="flex-1">{phase === 'card' ? 'Se procesează plata cu cardul (simulare)…' : 'Se salvează în balanță…'}</span>
          <Loader2 size={18} className="animate-spin" />
        </div>
      )}
      {error && <Notice error>{error}</Notice>}
      <Button className="mt-5 h-14 w-full rounded-full text-[15px] font-semibold" disabled={busy || !valid} onClick={deposit}>
        {busy ? <Loader2 className="animate-spin" /> : <Plus />}Depozitează în balanță{valid ? ` · ${money(amount)} lei` : ''}
      </Button>
      <p className="mt-3 flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <ShieldCheck size={14} />Plată simulată · nu se folosesc carduri sau bani reali{isCloud ? ' · salvat în Firebase' : ''}
      </p>
    </section>
  );
}
