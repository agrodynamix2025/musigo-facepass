// Firestore document model and pure mapping helpers (no Firebase imports, unit-tested).
//   participants/{uid}                      → ParticipantDoc
//   participants/{uid}/transactions/{id}    → TransactionDoc (append-only history)
//   participants/{uid}/entries/{id}         → EntryDoc (append-only history)
//   face_templates/{uid}                    → FaceTemplateDoc (created only with consent; vector filled by the backend)
// Biometric data is deliberately NOT part of the participant document: per FACEPASS_SPEC §2/§11 the face
// template is stored only encrypted (Fernet) by the backend and is never readable from the browser.
import type { Entry, Method, Participant, PaymentMethod, Transaction } from './simulation';

export type TicketStatus = 'VALID' | 'REVOKED';
export type BraceletStatus = 'NONE' | 'ACTIVE' | 'BLOCKED';
export type FaceStatus = 'NOT_ENROLLED' | 'PENDING' | 'CONFIRMED';

/** Version of the consent text shown in the app (FACEPASS_SPEC §2.3: the version is stored with the consent). */
export const CONSENT_TEXT_VERSION = 'v1';
/** Face embedding settings the backend will use (OpenCV Zoo SFace → 128 numbers). */
export const FACE_EMBEDDING_DIM = 128;
export const FACE_MODEL = 'opencv_zoo/face_recognition_sface_2021dec';

export interface ParticipantDoc {
  name: string;
  email: string;
  ticket_code: string;
  ticket_status: TicketStatus;
  nfc_uid: string | null; // linked when the bracelet is handed out (first entry)
  bracelet_status: BraceletStatus;
  balance: number;
  face_consent: boolean;
  face_status: FaceStatus;
  inside: boolean;
  consent_text_version: string | null;
  consent_given_at: Date | null;
  consent_withdrawn_at: Date | null;
  /** Ledger entry that produced the current balance (every balance change must point to one). */
  last_tx_id: string | null;
}

/** Placeholder for the face template. `embedding_encrypted` stays null until the face engine exists. */
export interface FaceTemplateDoc {
  embedding_encrypted: string | null; // Fernet ciphertext of the 128 float32 values (backend only)
  embedding_dim: number;
  model: string;
  status: 'EMPTY' | 'PENDING_CONFIRMATION' | 'CONFIRMED';
  consent_text_version: string;
}

/** Ledger entry in participants/{uid}/transactions: every top-up and payment, including rejected payments. */
export interface TransactionDoc {
  type: 'PAYMENT' | 'TOP_UP';
  amount: number;
  merchant: string;
  method: PaymentMethod;
  station_id: string | null;
  status: 'CONFIRMED' | 'REJECTED';
  reason: string | null;
  balance_after: number;
}

export interface EntryDoc {
  gate: string;
  direction: 'in' | 'out';
  method: Method;
  result: 'GRANTED';
}

/** Marker replaced by Firestore's serverTimestamp() when the patch is written (keeps this module Firebase-free). */
export interface ServerTime { readonly __serverTime: true }
export const SERVER_TIME: ServerTime = Object.freeze({ __serverTime: true as const });
export const isServerTime = (v: unknown): v is ServerTime => typeof v === 'object' && v !== null && '__serverTime' in v;

type TimeKey = 'consent_given_at' | 'consent_withdrawn_at';
export type ParticipantPatch = { [K in keyof ParticipantDoc]?: K extends TimeKey ? Date | null | ServerTime : ParticipantDoc[K] };

export const DEMO_START_BALANCE = 150;

type Rand = (n: number) => number; // returns an integer in [0, n)

const cryptoRand: Rand = n => {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return (buf[0] ?? 0) % n;
};

const digits = (count: number, rand: Rand) => Array.from({ length: count }, () => rand(10)).join('');

/** Ticket code generated automatically "at purchase", e.g. FP-849213. */
export function newTicketCode(rand: Rand = cryptoRand): string {
  return `FP-${digits(6, rand)}`;
}

/** Bracelet id in the format used across the UI, e.g. NFC-83921. */
export function newBraceletId(rand: Rand = cryptoRand): string {
  return `NFC-${digits(5, rand)}`;
}

/** Default document for a brand-new participant (name/email come from Google or the sign-up form). */
export function newParticipantDoc(input: { name: string; email: string }, rand: Rand = cryptoRand): ParticipantDoc {
  return {
    name: input.name.trim().slice(0, 120) || input.email.split('@')[0] || 'Participant',
    email: input.email,
    ticket_code: newTicketCode(rand),
    ticket_status: 'VALID',
    nfc_uid: null,
    bracelet_status: 'NONE',
    balance: DEMO_START_BALANCE,
    face_consent: false,
    face_status: 'NOT_ENROLLED',
    inside: false,
    consent_text_version: null,
    consent_given_at: null,
    consent_withdrawn_at: null,
    last_tx_id: null,
  };
}

/** Empty face template created together with the consent (no vector yet). */
export function faceTemplatePlaceholder(): FaceTemplateDoc {
  return { embedding_encrypted: null, embedding_dim: FACE_EMBEDDING_DIM, model: FACE_MODEL, status: 'EMPTY', consent_text_version: CONSENT_TEXT_VERSION };
}

const TICKET: readonly TicketStatus[] = ['VALID', 'REVOKED'];
const BRACELET: readonly BraceletStatus[] = ['NONE', 'ACTIVE', 'BLOCKED'];
const FACE: readonly FaceStatus[] = ['NOT_ENROLLED', 'PENDING', 'CONFIRMED'];
const METHODS: readonly Method[] = ['face', 'qr', 'nfc'];

const str = (v: unknown) => (typeof v === 'string' ? v : null);
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);

/** Accepts a Firestore Timestamp (duck-typed), a Date or an ISO string. */
export function toDate(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (v && typeof v === 'object' && 'toDate' in v && typeof (v as { toDate: unknown }).toDate === 'function') return (v as { toDate: () => Date }).toDate();
  if (typeof v === 'string') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** Defensive parse of a Firestore snapshot; returns null if the shape is not a participant. */
export function parseParticipantDoc(data: unknown): ParticipantDoc | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const name = str(d['name']);
  const email = str(d['email']);
  const ticket = str(d['ticket_code']);
  if (name === null || email === null || ticket === null) return null;
  return {
    name,
    email,
    ticket_code: ticket,
    ticket_status: pick(d['ticket_status'], TICKET, 'VALID'),
    nfc_uid: str(d['nfc_uid']),
    bracelet_status: pick(d['bracelet_status'], BRACELET, 'NONE'),
    balance: typeof d['balance'] === 'number' && Number.isFinite(d['balance']) ? d['balance'] : 0,
    face_consent: d['face_consent'] === true,
    face_status: pick(d['face_status'], FACE, 'NOT_ENROLLED'),
    inside: d['inside'] === true,
    consent_text_version: str(d['consent_text_version']),
    consent_given_at: toDate(d['consent_given_at']),
    consent_withdrawn_at: toDate(d['consent_withdrawn_at']),
    last_tx_id: str(d['last_tx_id']),
  };
}

/** Firestore document → participant used by the shared FacePass store and simulation rules. */
export function docToParticipant(uid: string, doc: ParticipantDoc): Participant {
  return {
    id: uid,
    name: doc.name,
    email: doc.email,
    ticket: doc.ticket_code,
    balance: doc.balance,
    consent: doc.face_consent,
    enrolled: doc.face_consent && doc.face_status === 'CONFIRMED',
    braceletBlocked: doc.bracelet_status === 'BLOCKED',
    inside: doc.inside,
    braceletId: doc.nfc_uid,
    consentVersion: doc.consent_text_version,
    consentGivenAt: doc.consent_given_at ? doc.consent_given_at.toISOString() : null,
    consentWithdrawnAt: doc.consent_withdrawn_at ? doc.consent_withdrawn_at.toISOString() : null,
  };
}

/** Face status derived from the participant's consent/enrollment flags. */
export function faceStatusOf(p: Pick<Participant, 'consent' | 'enrolled'>): FaceStatus {
  if (!p.consent) return 'NOT_ENROLLED';
  return p.enrolled ? 'CONFIRMED' : 'PENDING';
}

/**
 * Fields that changed locally and must be written back to Firestore.
 * Ticket fields and email are never sent (they are locked by the security rules).
 * The balance is never sent from here either: it changes only through the wallet ledger (wallet-service.ts).
 * Giving consent records the text version + time; withdrawing records the withdrawal time.
 */
export function participantToDocPatch(p: Participant, prev: ParticipantDoc): ParticipantPatch {
  const next: ParticipantPatch = {};
  const name = p.name.trim();
  if (name && name !== prev.name) next.name = name.slice(0, 120);
  if (p.consent !== prev.face_consent) {
    next.face_consent = p.consent;
    if (p.consent) {
      next.consent_text_version = CONSENT_TEXT_VERSION;
      next.consent_given_at = SERVER_TIME;
      next.consent_withdrawn_at = null;
    } else {
      next.consent_withdrawn_at = SERVER_TIME;
    }
  }
  const face = faceStatusOf(p);
  if (face !== prev.face_status) next.face_status = face;
  // A blocked bracelet can only stay blocked; unblocking is an operator action.
  const bracelet: BraceletStatus = p.braceletBlocked || prev.bracelet_status === 'BLOCKED' ? 'BLOCKED' : prev.bracelet_status;
  if (bracelet !== prev.bracelet_status) next.bracelet_status = bracelet;
  if (p.inside !== prev.inside) next.inside = p.inside;
  return next;
}

/** Spec §1: the participant receives (and links) a bracelet at the first successful entry. */
export function withFirstEntryBracelet(prev: ParticipantDoc, patch: ParticipantPatch, rand: Rand = cryptoRand): ParticipantPatch {
  if (patch.inside === true && prev.nfc_uid === null && prev.bracelet_status === 'NONE') {
    return { ...patch, nfc_uid: newBraceletId(rand), bracelet_status: 'ACTIVE' };
  }
  return patch;
}

/** Local (optimistic) view of the document after a patch; server times become "now". */
export function applyPatch(prev: ParticipantDoc, patch: ParticipantPatch, now = new Date()): ParticipantDoc {
  const next = { ...prev } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) next[k] = isServerTime(v) ? now : v;
  return next as unknown as ParticipantDoc;
}

/* ---------- History ---------- */

export const entryToDoc = (e: Entry): EntryDoc => ({ gate: e.gate.slice(0, 80), direction: e.direction, method: e.method, result: 'GRANTED' });

/** "21:14" plus a day label when the moment is not today (e.g. "11 dec."). */
export function timeLabels(at: Date, now = new Date()): { time: string; day?: string } {
  const time = at.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' });
  const sameDay = at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate();
  return sameDay ? { time } : { time, day: at.toLocaleDateString('ro-RO', { day: 'numeric', month: 'short' }) };
}

const PAYMENT_METHODS: readonly PaymentMethod[] = ['face', 'qr', 'nfc', 'card'];

export function transactionFromDoc(uid: string, id: string, data: unknown, now = new Date()): Transaction | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const amount = d['amount'];
  const merchant = str(d['merchant']);
  if (typeof amount !== 'number' || merchant === null) return null;
  const at = toDate(d['created_at']) ?? now;
  const tx: Transaction = {
    id,
    participantId: uid,
    merchant,
    amount,
    method: pick(d['method'], PAYMENT_METHODS, 'qr'),
    type: d['type'] === 'TOP_UP' ? 'TOP_UP' : 'PAYMENT',
    status: d['status'] === 'REJECTED' ? 'REJECTED' : 'CONFIRMED',
    ...timeLabels(at, now),
  };
  if (typeof d['balance_after'] === 'number') tx.balanceAfter = d['balance_after'];
  const reason = str(d['reason']);
  if (reason) tx.reason = reason;
  return tx;
}

export function entryFromDoc(uid: string, id: string, data: unknown, now = new Date()): Entry | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const gate = str(d['gate']);
  const direction = d['direction'];
  if (gate === null || (direction !== 'in' && direction !== 'out')) return null;
  const at = toDate(d['created_at']) ?? now;
  return { id, participantId: uid, gate, direction, method: pick(d['method'], METHODS, 'qr'), ...timeLabels(at, now) };
}
