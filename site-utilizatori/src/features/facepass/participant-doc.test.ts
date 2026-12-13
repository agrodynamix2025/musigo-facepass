import { describe, expect, it } from 'vitest';
import {
  CONSENT_TEXT_VERSION,
  DEMO_START_BALANCE,
  SERVER_TIME,
  applyPatch,
  docToParticipant,
  entryFromDoc,
  entryToDoc,
  faceStatusOf,
  faceTemplatePlaceholder,
  isServerTime,
  newBraceletId,
  newParticipantDoc,
  newTicketCode,
  parseParticipantDoc,
  participantToDocPatch,
  timeLabels,
  transactionFromDoc,
  withFirstEntryBracelet,
  type ParticipantDoc,
} from './participant-doc';

const fixed = (n: number) => 7 % n; // deterministic "random" for tests

const base: ParticipantDoc = {
  name: 'Ana Popescu', email: 'ana@gmail.com', ticket_code: 'FP-849200', ticket_status: 'VALID',
  nfc_uid: null, bracelet_status: 'NONE', balance: 150, face_consent: false, face_status: 'NOT_ENROLLED', inside: false,
  consent_text_version: null, consent_given_at: null, consent_withdrawn_at: null, last_tx_id: null,
};

describe('participants/{uid} document model', () => {
  it('generates ticket codes and bracelet ids in the expected format', () => {
    expect(newTicketCode()).toMatch(/^FP-\d{6}$/);
    expect(newBraceletId()).toMatch(/^NFC-\d{5}$/);
    expect(newTicketCode(fixed)).toBe('FP-777777');
  });

  it('creates a new participant with safe defaults and no biometric data', () => {
    const doc = newParticipantDoc({ name: 'Ana Popescu', email: 'ana@gmail.com' }, fixed);
    expect(doc).toEqual({ ...base, ticket_code: 'FP-777777', balance: DEMO_START_BALANCE });
    expect(Object.keys(doc)).not.toContain('face_embedding');
  });

  it('falls back to the e-mail name when Google gives no display name', () => {
    expect(newParticipantDoc({ name: '  ', email: 'mihai@gmail.com' }).name).toBe('mihai');
  });

  it('maps a document to the shared participant model', () => {
    const given = new Date('2026-12-12T10:00:00Z');
    const p = docToParticipant('uid-1', { ...base, face_consent: true, face_status: 'CONFIRMED', bracelet_status: 'BLOCKED', nfc_uid: 'NFC-83921', consent_text_version: 'v1', consent_given_at: given });
    expect(p).toMatchObject({ id: 'uid-1', ticket: 'FP-849200', consent: true, enrolled: true, braceletBlocked: true, braceletId: 'NFC-83921', consentVersion: 'v1', consentGivenAt: given.toISOString(), consentWithdrawnAt: null });
  });

  it('derives face status from consent and enrollment', () => {
    expect(faceStatusOf({ consent: false, enrolled: true })).toBe('NOT_ENROLLED');
    expect(faceStatusOf({ consent: true, enrolled: false })).toBe('PENDING');
    expect(faceStatusOf({ consent: true, enrolled: true })).toBe('CONFIRMED');
  });

  it('only writes back fields that changed, never ticket, e-mail or balance (balance goes through the ledger)', () => {
    const p = { ...docToParticipant('uid-1', base), name: 'Ana Maria Popescu', balance: 9999, email: 'hacker@x.ro', ticket: 'FP-000000' };
    expect(participantToDocPatch(p, base)).toEqual({ name: 'Ana Maria Popescu' });
    expect(participantToDocPatch(docToParticipant('uid-1', base), base)).toEqual({});
  });

  it('keeps a blocked bracelet blocked', () => {
    const blocked = { ...base, bracelet_status: 'BLOCKED' as const, nfc_uid: 'NFC-1' };
    const p = { ...docToParticipant('uid-1', blocked), braceletBlocked: false };
    expect(participantToDocPatch(p, blocked)).toEqual({});
    expect(participantToDocPatch({ ...docToParticipant('uid-1', base), braceletBlocked: true }, base)).toEqual({ bracelet_status: 'BLOCKED' });
  });

  it('giving consent records the text version and the time', () => {
    const p = { ...docToParticipant('uid-1', base), consent: true, enrolled: true };
    const patch = participantToDocPatch(p, base);
    expect(patch).toMatchObject({ face_consent: true, face_status: 'CONFIRMED', consent_text_version: CONSENT_TEXT_VERSION, consent_withdrawn_at: null });
    expect(isServerTime(patch.consent_given_at)).toBe(true);
  });

  it('withdrawing consent records the withdrawal time and keeps the original consent record', () => {
    const enrolled = { ...base, face_consent: true, face_status: 'CONFIRMED' as const, consent_text_version: 'v1', consent_given_at: new Date('2026-12-12T10:00:00Z') };
    const p = { ...docToParticipant('uid-1', enrolled), consent: false, enrolled: false };
    const patch = participantToDocPatch(p, enrolled);
    expect(patch).toEqual({ face_consent: false, face_status: 'NOT_ENROLLED', consent_withdrawn_at: SERVER_TIME });
  });

  it('applies a patch locally, turning server times into "now"', () => {
    const now = new Date('2026-12-12T12:00:00Z');
    const next = applyPatch(base, { face_consent: true, consent_given_at: SERVER_TIME, consent_text_version: 'v1' }, now);
    expect(next).toMatchObject({ face_consent: true, consent_given_at: now, consent_text_version: 'v1', balance: 150 });
  });

  it('links a bracelet at the first entry only', () => {
    const first = withFirstEntryBracelet(base, { inside: true }, fixed);
    expect(first).toEqual({ inside: true, nfc_uid: 'NFC-77777', bracelet_status: 'ACTIVE' });
    const again = withFirstEntryBracelet({ ...base, nfc_uid: 'NFC-1', bracelet_status: 'ACTIVE' }, { inside: true }, fixed);
    expect(again).toEqual({ inside: true });
  });

  it('rejects malformed snapshots and ignores unknown fields such as face_embedding', () => {
    expect(parseParticipantDoc(null)).toBeNull();
    expect(parseParticipantDoc({ name: 'x' })).toBeNull();
    const parsed = parseParticipantDoc({ ...base, face_embedding: [0.12, -0.34], balance: 'lots' });
    expect(parsed).toEqual({ ...base, balance: 0 });
  });

  it('parses Firestore timestamps (duck-typed) and older documents without consent fields', () => {
    const given = new Date('2026-12-12T10:00:00Z');
    const { consent_text_version: _v, consent_given_at: _g, consent_withdrawn_at: _w, ...old } = base;
    expect(parseParticipantDoc(old)).toEqual(base);
    expect(parseParticipantDoc({ ...base, consent_given_at: { toDate: () => given } })?.consent_given_at).toEqual(given);
  });
});

describe('face template placeholder', () => {
  it('has assignable fields but no vector yet', () => {
    expect(faceTemplatePlaceholder()).toEqual({ embedding_encrypted: null, embedding_dim: 128, model: 'opencv_zoo/face_recognition_sface_2021dec', status: 'EMPTY', consent_text_version: 'v1' });
  });
});

describe('history (transactions / entries)', () => {
  const now = new Date(2026, 11, 12, 22, 0);

  it('serializes entries with only the allowed fields', () => {
    expect(entryToDoc({ id: 'EN-1', participantId: 'u', gate: 'Poarta A', time: '21:14', direction: 'in', method: 'qr' }))
      .toEqual({ gate: 'Poarta A', direction: 'in', method: 'qr', result: 'GRANTED' });
  });

  it('labels events from today with the time only and older ones with the day', () => {
    expect(timeLabels(new Date(2026, 11, 12, 21, 14), now)).toEqual({ time: '21:14' });
    const older = timeLabels(new Date(2026, 11, 11, 9, 5), now);
    expect(older.time).toBe('09:05');
    expect(older.day).toBeDefined();
  });

  it('reads ledger entries (payments, top-ups, rejections) back into store items', () => {
    const at = { toDate: () => new Date(2026, 11, 12, 21, 14) };
    const tx = transactionFromDoc('u', 'PAY-1', { type: 'PAYMENT', amount: 15, merchant: 'Bar Central', method: 'face', station_id: 'bar-central', status: 'CONFIRMED', reason: null, balance_after: 135, created_at: at }, now);
    expect(tx).toEqual({ id: 'PAY-1', participantId: 'u', merchant: 'Bar Central', amount: 15, method: 'face', type: 'PAYMENT', status: 'CONFIRMED', balanceAfter: 135, time: '21:14' });
    const topUp = transactionFromDoc('u', 'TOPUP-1', { type: 'TOP_UP', amount: 50, merchant: 'Alimentare cont', method: 'card', status: 'CONFIRMED', balance_after: 200, created_at: at }, now);
    expect(topUp).toMatchObject({ type: 'TOP_UP', method: 'card', amount: 50, balanceAfter: 200 });
    const rejected = transactionFromDoc('u', 'PAY-2', { type: 'PAYMENT', amount: 500, merchant: 'Bar Central', method: 'qr', status: 'REJECTED', reason: 'INSUFFICIENT_FUNDS', balance_after: 10, created_at: at }, now);
    expect(rejected).toMatchObject({ status: 'REJECTED', reason: 'INSUFFICIENT_FUNDS' });
    const en = entryFromDoc('u', 'EN-1', { gate: 'Poarta A', direction: 'out', method: 'qr', result: 'GRANTED', created_at: new Date(2026, 11, 12, 18, 40) }, now);
    expect(en).toEqual({ id: 'EN-1', participantId: 'u', gate: 'Poarta A', direction: 'out', method: 'qr', time: '18:40' });
    expect(transactionFromDoc('u', 'x', { merchant: 'Bar' }, now)).toBeNull();
    expect(entryFromDoc('u', 'x', { gate: 'Poarta A', direction: 'sideways' }, now)).toBeNull();
  });
});
