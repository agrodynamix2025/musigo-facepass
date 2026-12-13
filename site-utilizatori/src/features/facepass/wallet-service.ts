// Wallet on Firestore: live balance, top-ups and payments.
// Every balance change is an atomic Firestore transaction that also writes a ledger entry in
// participants/{uid}/transactions; firestore.rules reject any balance change without a matching entry.
import { doc, onSnapshot, runTransaction, serverTimestamp, type Firestore } from 'firebase/firestore';
import { getFirebaseDb } from '@/lib/firebase';
import { participantRef, PARTICIPANTS } from './cloud';
import { parseParticipantDoc, type TransactionDoc } from './participant-doc';
import type { Method } from './simulation';
import { planPayment, planTopUp, TOP_UP_MERCHANT, walletMessages, type WalletErrorCode } from './wallet';

export class WalletError extends Error {
  constructor(public readonly code: WalletErrorCode, public readonly transactionId?: string, public readonly balance?: number) {
    super(walletMessages[code]);
    this.name = 'WalletError';
  }
}

export type WalletResult = { transactionId: string; balanceAfter: number };

function requireDb(): Firestore {
  const db = getFirebaseDb();
  if (!db) throw new WalletError('NOT_CONFIGURED');
  return db;
}

const txRef = (db: Firestore, uid: string, id: string) => doc(db, PARTICIPANTS, uid, 'transactions', id);

const newTxId = (prefix: 'TOPUP' | 'PAY') => {
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(3)), b => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${Date.now()}-${suffix}`;
};

/** Live balance of a participant (no page refresh). Returns an unsubscribe function. */
export function subscribeToBalance(uid: string, callback: (balance: number) => void, onError?: (error: unknown) => void): () => void {
  const db = getFirebaseDb();
  if (!db) return () => undefined;
  return onSnapshot(
    participantRef(db, uid),
    snap => {
      const account = parseParticipantDoc(snap.data());
      if (account) callback(account.balance);
    },
    error => onError?.(error),
  );
}

/** Adds whole lei to the balance and records a TOP_UP ledger entry, atomically. */
export async function topUpBalance(uid: string, amount: number, method: 'card' = 'card'): Promise<WalletResult> {
  const db = requireDb();
  const transactionId = newTxId('TOPUP');
  return runTransaction(db, async tx => {
    const account = parseParticipantDoc((await tx.get(participantRef(db, uid))).data());
    if (!account) throw new WalletError('NOT_FOUND');
    const plan = planTopUp(account.balance, amount);
    if (!plan.ok) throw new WalletError(plan.reason);
    const entry: TransactionDoc = { type: 'TOP_UP', amount, merchant: TOP_UP_MERCHANT, method, station_id: null, status: 'CONFIRMED', reason: null, balance_after: plan.balanceAfter };
    tx.set(txRef(db, uid, transactionId), { ...entry, created_at: serverTimestamp() });
    tx.update(participantRef(db, uid), { balance: plan.balanceAfter, last_tx_id: transactionId, updated_at: serverTimestamp() });
    return { transactionId, balanceAfter: plan.balanceAfter };
  });
}

/**
 * Debits a confirmed payment, atomically with its PAYMENT ledger entry.
 * Insufficient funds or a blocked bracelet (bracelet payments only) → a REJECTED entry is saved,
 * the balance stays untouched and a WalletError with a clear message is thrown.
 */
export async function payFromBalance(uid: string, amount: number, method: Method, stationId: string, merchant: string): Promise<WalletResult> {
  const db = requireDb();
  const transactionId = newTxId('PAY');
  const outcome = await runTransaction(db, async tx => {
    const account = parseParticipantDoc((await tx.get(participantRef(db, uid))).data());
    if (!account) throw new WalletError('NOT_FOUND');
    const plan = planPayment(account, amount, method);
    if (!plan.ok && plan.reason === 'INVALID_AMOUNT') throw new WalletError('INVALID_AMOUNT');
    const base = { type: 'PAYMENT' as const, amount, merchant, method, station_id: stationId };
    if (!plan.ok) {
      const rejected: TransactionDoc = { ...base, status: 'REJECTED', reason: plan.reason, balance_after: plan.balanceAfter };
      tx.set(txRef(db, uid, transactionId), { ...rejected, created_at: serverTimestamp() });
      return plan;
    }
    const confirmed: TransactionDoc = { ...base, status: 'CONFIRMED', reason: null, balance_after: plan.balanceAfter };
    tx.set(txRef(db, uid, transactionId), { ...confirmed, created_at: serverTimestamp() });
    tx.update(participantRef(db, uid), { balance: plan.balanceAfter, last_tx_id: transactionId, updated_at: serverTimestamp() });
    return plan;
  });
  if (!outcome.ok) throw new WalletError(outcome.reason, transactionId, outcome.balanceAfter);
  return { transactionId, balanceAfter: outcome.balanceAfter };
}
