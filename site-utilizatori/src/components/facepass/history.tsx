import { ArrowDownLeft, ArrowUpRight, ReceiptText, DoorOpen, ScanFace, QrCode, Nfc, CreditCard } from 'lucide-react';
import { useFacePass } from '@/features/facepass/store';
import { methodNames, money, paymentMethodNames, type PaymentMethod } from '@/features/facepass/simulation';
import { walletMessages, type WalletErrorCode } from '@/features/facepass/wallet';
import { cn } from '@/lib/utils';

const MethodIcon = ({ method }: { method: PaymentMethod }) => {
  const Icon = method === 'face' ? ScanFace : method === 'qr' ? QrCode : method === 'card' ? CreditCard : Nfc;
  return <Icon size={14} className="text-muted-foreground" />;
};

/** Short label for a rejected payment (e.g. "Sold insuficient"). */
export const rejectionLabel = (reason?: string) =>
  reason === 'INSUFFICIENT_FUNDS' ? 'Sold insuficient' : reason === 'BRACELET_BLOCKED' ? 'Brățară blocată' : reason ? walletMessages[reason as WalletErrorCode] ?? 'Respinsă' : 'Respinsă';

export function TransactionHistory({ participantId }: { participantId: string }) {
  const { transactions } = useFacePass();
  const rows = transactions.filter(t => t.participantId === participantId);
  if (!rows.length) return <div className="empty-state"><ReceiptText size={32} strokeWidth={1.3} /><p className="text-sm">Încă nu ai tranzacții.</p></div>;
  return (
    <div className="overflow-x-auto">
      <table className="data-list">
        <thead><tr><th>DESCRIERE</th><th>METODĂ</th><th>SUMĂ</th></tr></thead>
        <tbody>
          {rows.map(t => {
            const topUp = t.type === 'TOP_UP';
            const rejected = t.status === 'REJECTED';
            return (
              <tr key={t.id}>
                <td>
                  <span className="font-medium block">{t.merchant}</span>
                  <span className="subtle-label block mt-1">
                    {t.time} · {t.day ?? 'Astăzi'}
                    {rejected && <span className="ml-2 text-destructive normal-case tracking-normal">· Respinsă: {rejectionLabel(t.reason)}</span>}
                  </span>
                </td>
                <td><span className="inline-flex items-center gap-2 text-muted-foreground"><MethodIcon method={t.method} />{paymentMethodNames[t.method]}</span></td>
                <td className={cn('num font-mono whitespace-nowrap', topUp && 'text-success', rejected && 'text-muted-foreground line-through')}>
                  {topUp ? '+' : '−'}{money(t.amount)} lei
                  {t.balanceAfter !== undefined && !rejected && <span className="block text-[11px] text-muted-foreground no-underline">sold {money(t.balanceAfter)} lei</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function EntryHistory({ participantId }: { participantId: string }) {
  const { entries } = useFacePass();
  const rows = entries.filter(t => t.participantId === participantId);
  if (!rows.length) return <div className="empty-state"><DoorOpen size={32} strokeWidth={1.3} /><p className="text-sm">Nicio intrare înregistrată încă.</p></div>;
  return (
    <div className="overflow-x-auto">
      <table className="data-list">
        <thead><tr><th>ACCES</th><th>METODĂ</th><th>ORA</th></tr></thead>
        <tbody>
          {rows.map(t => (
            <tr key={t.id}>
              <td>
                <span className="font-medium flex gap-2 items-center">
                  {t.direction === 'in' ? <ArrowDownLeft size={15} className="text-primary" /> : <ArrowUpRight size={15} className="text-muted-foreground" />}
                  {t.direction === 'in' ? 'Intrare' : 'Ieșire'} · {t.gate}
                </span>
              </td>
              <td><span className="inline-flex items-center gap-2 text-muted-foreground"><MethodIcon method={t.method} />{methodNames[t.method]}</span></td>
              <td className="num font-mono whitespace-nowrap">{t.day ? `${t.day} · ` : ''}{t.time}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
