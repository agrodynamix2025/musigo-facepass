export type Method = 'face' | 'nfc' | 'qr';
export type Participant = {
  id: string; name: string; email: string; ticket: string; balance: number;
  consent: boolean; enrolled: boolean; braceletBlocked: boolean; inside: boolean;
  /** Linked bracelet id (e.g. "NFC-83921"); null = not handed out yet; undefined = demo participant. */
  braceletId?: string | null;
  /** Consent record (FACEPASS_SPEC §2.3) for Firebase-backed accounts. ISO dates. */
  consentVersion?: string | null;
  consentGivenAt?: string | null;
  consentWithdrawnAt?: string | null;
};
/** How money moved: identification method for payments, 'card' for (simulated) top-ups. */
export type PaymentMethod = Method | 'card';
/**
 * `day` is set when the event did not happen today (e.g. "11 dec.").
 * `type` defaults to PAYMENT and `status` to CONFIRMED (demo history has neither).
 */
export type Transaction = {
  id: string; participantId: string; merchant: string; amount: number; time: string; method: PaymentMethod; day?: string;
  type?: 'PAYMENT' | 'TOP_UP'; status?: 'CONFIRMED' | 'REJECTED'; balanceAfter?: number; reason?: string;
};
export type Entry = { id: string; participantId: string; gate: string; time: string; direction: 'in' | 'out'; method: Method; day?: string };
export const methodNames: Record<Method, string> = { face: 'Față', nfc: 'Brățară NFC', qr: 'Cod QR' };
export const paymentMethodNames: Record<PaymentMethod, string> = { ...methodNames, card: 'Card (simulat)' };
export const demoParticipants: Participant[] = [
  { id: 'ana', name: 'Ana Popescu', email: 'ana.popescu@example.com', ticket: 'FP-2026-008421', balance: 150, consent: true, enrolled: true, braceletBlocked: false, inside: false },
  { id: 'mihai', name: 'Mihai Ionescu', email: 'mihai.ionescu@example.com', ticket: 'FP-2026-008422', balance: 85, consent: false, enrolled: false, braceletBlocked: false, inside: false },
];
export function identify(participant: Participant, method: Method, uncertain = false): string | null {
  if (method === 'face' && (!participant.consent || !participant.enrolled)) return 'Identificarea facială nu este activă. Folosește QR sau brățara.';
  if (method === 'face' && uncertain) return 'Identificare neconcludentă. Folosește QR sau brățara.';
  if (method === 'nfc' && participant.braceletBlocked) return 'Brățară blocată. Folosește QR sau fața.';
  return null;
}
export function gateError(participant: Participant, method: Method, direction: 'in' | 'out', uncertain = false): string | null {
  const error = identify(participant, method, uncertain);
  if (error) return error;
  if (direction === 'in' && participant.inside) return 'Acces refuzat · deja în interior.';
  if (direction === 'out' && !participant.inside) return 'Ieșire refuzată · participantul nu este în interior.';
  return null;
}
export function paymentError(participant: Participant, method: Method, amount: number, accepted: boolean): string | null {
  if (!accepted) return 'Plata necesită confirmarea participantului.';
  const error = identify(participant, method);
  if (error) return error;
  if (!Number.isFinite(amount) || amount <= 0) return 'Adaugă cel puțin un produs.';
  if (amount > participant.balance) return 'Sold insuficient.';
  return null;
}
export function balanceAfterPayment(participant: Participant, method: Method, amount: number, accepted: boolean): number {
  return paymentError(participant, method, amount, accepted) ? participant.balance : Math.round((participant.balance - amount) * 100) / 100;
}
export function canBlockBracelet(confirmed: boolean, pin: string): boolean { return confirmed && pin === '1234'; }
export const KIOSK_TIMEOUT_MS = 60_000;
export function money(value: number) { return new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 2 }).format(value); }
