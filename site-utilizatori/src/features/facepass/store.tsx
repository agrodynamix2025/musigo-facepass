import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { balanceAfterPayment, demoParticipants, gateError, paymentError, type Entry, type Method, type Participant, type Transaction } from './simulation';

/** State of the optional Firebase sync (see features/facepass/cloud-sync.tsx). */
export type CloudStatus =
  | { state: 'off' }
  | { state: 'signed-out' }
  | { state: 'connecting' }
  | { state: 'ready'; email: string }
  | { state: 'error'; message: string };

/** Emitted synchronously for every new history item, so a persistence layer never misses one. */
export type HistoryEvent = { kind: 'transaction'; item: Transaction } | { kind: 'entry'; item: Entry };

type Store = {
  participants: Participant[]; transactions: Transaction[]; entries: Entry[]; registered: boolean;
  update: (id: string, patch: Partial<Participant>) => void;
  register: (name: string, email: string, ticket: string) => void;
  pay: (id: string, method: Method, amount: number) => string | null;
  /** Demo (local) top-up; Firebase accounts use wallet-service.topUpBalance instead. */
  topUp: (id: string, amount: number) => void;
  access: (id: string, method: Method, direction: 'in' | 'out', uncertain: boolean) => string | null;
  useDemo: () => void;
  logout: () => void;
  /** Firebase-backed participant (signed-in user), if any. */
  cloudId: string | null;
  cloudStatus: CloudStatus;
  setCloud: (id: string | null, status: CloudStatus) => void;
  setCloudStatus: (status: CloudStatus) => void;
  upsertParticipant: (participant: Participant) => void;
  removeParticipant: (id: string) => void;
  /** Replaces one participant's history with the persisted one (omit a list to keep it). */
  setHistory: (participantId: string, history: { transactions?: Transaction[]; entries?: Entry[] }) => void;
  setRecorder: (recorder: ((event: HistoryEvent) => void) | null) => void;
};
const Context = createContext<Store | null>(null);
const time = () => new Date().toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' });
export function FacePassProvider({ children }: { children: ReactNode }) {
  const [participants, setParticipants] = useState<Participant[]>(demoParticipants.map(p => ({ ...p })));
  const [registered, setRegistered] = useState(false);
  const [transactions, setTransactions] = useState<Transaction[]>([
    { id: 'tx3', participantId: 'ana', merchant: 'Bar Central', amount: 15, time: '21:14', method: 'face' },
    { id: 'tx2', participantId: 'ana', merchant: 'Stand 3', amount: 8, time: '19:40', method: 'qr' },
    { id: 'tx1', participantId: 'ana', merchant: 'Magazin Merch', amount: 60, time: '17:05', method: 'qr' },
  ]);
  const [entries, setEntries] = useState<Entry[]>([
    { id: 'e2', participantId: 'ana', gate: 'Poarta A', time: '18:40', direction: 'out', method: 'face' },
    { id: 'e1', participantId: 'ana', gate: 'Poarta A', time: '16:25', direction: 'in', method: 'qr' },
  ]);
  const [cloudId, setCloudId] = useState<string | null>(null);
  const [cloudStatus, setCloudStatus] = useState<CloudStatus>({ state: 'off' });
  const recorder = useRef<((event: HistoryEvent) => void) | null>(null);

  const update = (id: string, patch: Partial<Participant>) => setParticipants(previous => previous.map(p => p.id === id ? { ...p, ...patch } : p));
  const register = (name: string, email: string, ticket: string) => {
    update('ana', { name, email, ticket, consent: false, enrolled: false });
    setRegistered(true);
  };
  const pay = (id: string, method: Method, amount: number) => {
    const participant = participants.find(p => p.id === id);
    if (!participant) return 'Participant negăsit.';
    const error = paymentError(participant, method, amount, true);
    if (error) return error;
    update(id, { balance: balanceAfterPayment(participant, method, amount, true) });
    const tx: Transaction = { id: `TX-${Date.now()}`, participantId: id, merchant: 'Bar Central', amount, time: time(), method };
    setTransactions(previous => [tx, ...previous]);
    recorder.current?.({ kind: 'transaction', item: tx });
    return null;
  };
  const topUp = (id: string, amount: number) => {
    const participant = participants.find(p => p.id === id);
    if (!participant) return;
    const balanceAfter = participant.balance + amount;
    update(id, { balance: balanceAfter });
    setTransactions(previous => [{ id: `TU-${Date.now()}`, participantId: id, merchant: 'Alimentare cont', amount, time: time(), method: 'card', type: 'TOP_UP', status: 'CONFIRMED', balanceAfter }, ...previous]);
  };
  const access = (id: string, method: Method, direction: 'in' | 'out', uncertain: boolean) => {
    const participant = participants.find(p => p.id === id);
    if (!participant) return 'Participant negăsit.';
    const error = gateError(participant, method, direction, uncertain);
    if (error) return error;
    update(id, { inside: direction === 'in' });
    const entry: Entry = { id: `EN-${Date.now()}`, participantId: id, gate: 'Poarta A', time: time(), direction, method };
    setEntries(previous => [entry, ...previous]);
    recorder.current?.({ kind: 'entry', item: entry });
    return null;
  };
  const setCloud = (id: string | null, status: CloudStatus) => { setCloudId(id); setCloudStatus(status); };
  const upsertParticipant = (participant: Participant) => setParticipants(previous =>
    previous.some(p => p.id === participant.id) ? previous.map(p => (p.id === participant.id ? participant : p)) : [...previous, participant]);
  const removeParticipant = (id: string) => {
    setParticipants(previous => previous.filter(p => p.id !== id));
    setTransactions(previous => previous.filter(t => t.participantId !== id));
    setEntries(previous => previous.filter(e => e.participantId !== id));
  };
  const setHistory = (participantId: string, history: { transactions?: Transaction[]; entries?: Entry[] }) => {
    const persistedTx = history.transactions;
    const persistedEntries = history.entries;
    if (persistedTx) setTransactions(previous => [...persistedTx, ...previous.filter(t => t.participantId !== participantId)]);
    if (persistedEntries) setEntries(previous => [...persistedEntries, ...previous.filter(e => e.participantId !== participantId)]);
  };
  const setRecorder = (fn: ((event: HistoryEvent) => void) | null) => { recorder.current = fn; };

  return (
    <Context.Provider value={{ participants, transactions, entries, registered, update, register, pay, topUp, access, useDemo: () => setRegistered(true), logout: () => setRegistered(false), cloudId, cloudStatus, setCloud, setCloudStatus, upsertParticipant, removeParticipant, setHistory, setRecorder }}>
      {children}
    </Context.Provider>
  );
}
export function useFacePass() {
  const context = useContext(Context);
  if (!context) throw new Error('FacePassProvider is required.');
  return context;
}
