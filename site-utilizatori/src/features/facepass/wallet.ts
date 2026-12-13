// Wallet rules (pure, unit-tested): what a top-up or a payment does to the balance.
// The same arithmetic is enforced again by firestore.rules, so the browser cannot invent money.
// Amounts are whole lei: the rules compare balances exactly, so integers avoid floating-point drift.
import type { Method } from './simulation';

export const TOP_UP_PRESETS = [25, 50, 100, 200] as const;
export const MAX_TOP_UP = 1000;
export const MAX_PAYMENT = 10000;
export const TOP_UP_MERCHANT = 'Alimentare cont';

export type WalletRejection = 'INSUFFICIENT_FUNDS' | 'BRACELET_BLOCKED';
export type WalletErrorCode = WalletRejection | 'INVALID_AMOUNT' | 'NOT_FOUND' | 'NOT_CONFIGURED';

export const walletMessages: Record<WalletErrorCode, string> = {
  INSUFFICIENT_FUNDS: 'Sold insuficient. Alimentează contul din aplicație.',
  BRACELET_BLOCKED: 'Brățară blocată. Plătește cu fața sau cu codul QR.',
  INVALID_AMOUNT: `Suma trebuie să fie un număr întreg de lei, între 1 și ${MAX_TOP_UP}.`,
  NOT_FOUND: 'Contul nu a fost găsit în baza de date.',
  NOT_CONFIGURED: 'Firebase nu este configurat (mod demo).',
};

export const isWholeAmount = (amount: number, max: number) => Number.isInteger(amount) && amount >= 1 && amount <= max;

export type TopUpPlan = { ok: true; balanceAfter: number } | { ok: false; reason: 'INVALID_AMOUNT' };

export function planTopUp(balance: number, amount: number): TopUpPlan {
  if (!isWholeAmount(amount, MAX_TOP_UP)) return { ok: false, reason: 'INVALID_AMOUNT' };
  return { ok: true, balanceAfter: balance + amount };
}

export type PaymentPlan =
  | { ok: true; balanceAfter: number }
  | { ok: false; reason: WalletRejection; balanceAfter: number }
  | { ok: false; reason: 'INVALID_AMOUNT' };

/**
 * A blocked bracelet rejects only bracelet (NFC) payments; face and QR keep working (FACEPASS_SPEC §1, §3.3).
 * Nothing is debited unless the balance covers the whole amount.
 */
export function planPayment(account: { balance: number; bracelet_status: string }, amount: number, method: Method): PaymentPlan {
  if (!isWholeAmount(amount, MAX_PAYMENT)) return { ok: false, reason: 'INVALID_AMOUNT' };
  if (method === 'nfc' && account.bracelet_status === 'BLOCKED') return { ok: false, reason: 'BRACELET_BLOCKED', balanceAfter: account.balance };
  if (account.balance < amount) return { ok: false, reason: 'INSUFFICIENT_FUNDS', balanceAfter: account.balance };
  return { ok: true, balanceAfter: account.balance - amount };
}
