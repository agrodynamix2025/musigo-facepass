// Firestore access for FacePass. Kept apart from views and simulation rules so the
// FastAPI client can replace it later without touching the interfaces.
import type { User } from 'firebase/auth';
import {
  collection, doc, getDoc, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp, setDoc, updateDoc, writeBatch,
  type DocumentReference, type Firestore, type FirestoreError,
} from 'firebase/firestore';
import type { Entry, Transaction } from './simulation';
import {
  entryFromDoc, entryToDoc, faceTemplatePlaceholder, isServerTime, newParticipantDoc, parseParticipantDoc, transactionFromDoc,
  type ParticipantDoc, type ParticipantPatch,
} from './participant-doc';

export const PARTICIPANTS = 'participants';
export const FACE_TEMPLATES = 'face_templates';
const HISTORY_LIMIT = 100;

export const participantRef = (db: Firestore, uid: string): DocumentReference => doc(db, PARTICIPANTS, uid);
export const faceTemplateRef = (db: Firestore, uid: string): DocumentReference => doc(db, FACE_TEMPLATES, uid);

// One creation per user at a time in this tab: the auth listener and the sign-up form both call
// ensureParticipantDoc right after sign-up; without this they race and one commit fails with "already-exists".
const inFlight = new Map<string, Promise<ParticipantDoc>>();

/**
 * Creates `participants/{uid}` the first time a user signs in (name/email from Google or the sign-up form,
 * ticket code generated automatically). Idempotent and race-safe.
 */
export function ensureParticipantDoc(db: Firestore, user: User, preferredName?: string): Promise<ParticipantDoc> {
  const pending = inFlight.get(user.uid);
  if (pending) return pending;
  const job = createIfMissing(db, user, preferredName).finally(() => inFlight.delete(user.uid));
  inFlight.set(user.uid, job);
  return job;
}

async function createIfMissing(db: Firestore, user: User, preferredName?: string): Promise<ParticipantDoc> {
  const ref = participantRef(db, user.uid);
  try {
    return await runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      const existing = snap.exists() ? parseParticipantDoc(snap.data()) : null;
      if (existing) return existing;
      const fresh = newParticipantDoc({ name: preferredName ?? user.displayName ?? '', email: user.email ?? '' });
      tx.set(ref, { ...fresh, created_at: serverTimestamp(), updated_at: serverTimestamp() });
      return fresh;
    });
  } catch (err) {
    // Another tab/device created it in the meantime: use the document that now exists.
    const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (code === 'already-exists' || code === 'aborted' || code === 'failed-precondition') {
      const parsed = parseParticipantDoc((await getDoc(ref)).data());
      if (parsed) return parsed;
    }
    throw err;
  }
}

const toFirestore = (patch: ParticipantPatch) =>
  Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, isServerTime(v) ? serverTimestamp() : v]));

/**
 * Writes only the changed, client-mutable fields (validated again by firestore.rules).
 * A consent change is written atomically with its face template:
 * consent given → empty template created; consent withdrawn → template deleted immediately (spec §2.5).
 */
export function writeParticipantPatch(db: Firestore, uid: string, patch: ParticipantPatch): Promise<void> {
  const data = { ...toFirestore(patch), updated_at: serverTimestamp() };
  if (patch.face_consent === undefined) return updateDoc(participantRef(db, uid), data);
  const batch = writeBatch(db);
  batch.update(participantRef(db, uid), data);
  if (patch.face_consent) batch.set(faceTemplateRef(db, uid), { ...faceTemplatePlaceholder(), created_at: serverTimestamp(), updated_at: serverTimestamp() });
  else batch.delete(faceTemplateRef(db, uid));
  return batch.commit();
}

/* ---------- History (append-only subcollections) ---------- */
// Transactions (top-ups and payments) are written by wallet-service.ts, atomically with the balance.

export function recordEntry(db: Firestore, uid: string, e: Entry): Promise<void> {
  return setDoc(doc(db, PARTICIPANTS, uid, 'entries', e.id), { ...entryToDoc(e), created_at: serverTimestamp() });
}

/** Live history of the signed-in participant (newest first). Returns an unsubscribe function. */
export function subscribeHistory(
  db: Firestore,
  uid: string,
  onTransactions: (list: Transaction[]) => void,
  onEntries: (list: Entry[]) => void,
  onError: (err: FirestoreError) => void,
): () => void {
  const newestFirst = (name: 'transactions' | 'entries') => query(collection(db, PARTICIPANTS, uid, name), orderBy('created_at', 'desc'), limit(HISTORY_LIMIT));
  const unTx = onSnapshot(newestFirst('transactions'), snap => {
    onTransactions(snap.docs.map(d => transactionFromDoc(uid, d.id, d.data({ serverTimestamps: 'estimate' }))).filter((t): t is Transaction => t !== null));
  }, onError);
  const unEn = onSnapshot(newestFirst('entries'), snap => {
    onEntries(snap.docs.map(d => entryFromDoc(uid, d.id, d.data({ serverTimestamps: 'estimate' }))).filter((e): e is Entry => e !== null));
  }, onError);
  return () => { unTx(); unEn(); };
}
