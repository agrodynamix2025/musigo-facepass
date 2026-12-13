import { describe, expect, it } from 'vitest';
import { balanceAfterPayment, canBlockBracelet, demoParticipants, gateError, identify, KIOSK_TIMEOUT_MS, paymentError, type Participant } from './simulation';
const ana: Participant = { id: 'ana', name: 'Ana', email: 'ana@example.com', ticket: 'FP-1', balance: 150, consent: true, enrolled: true, braceletBlocked: false, inside: false };
describe('FacePass simulation rules', () => {
  it('deducts 23 lei only after Accept: 150 → 127', () => expect(balanceAfterPayment(ana, 'face', 23, true)).toBe(127));
  it('does not deduct before participant confirmation', () => expect(balanceAfterPayment(ana, 'face', 23, false)).toBe(150));
  it('rejects an insufficient balance', () => expect(paymentError(ana, 'qr', 151, true)).toBe('Sold insuficient.'));
  it('rejects NFC payments for a blocked bracelet', () => expect(balanceAfterPayment({ ...ana, braceletBlocked: true }, 'nfc', 23, true)).toBe(150));
  it('rejects NFC entry for a blocked bracelet', () => expect(gateError({ ...ana, braceletBlocked: true }, 'nfc', 'in')).toContain('Brățară blocată'));
  it('rejects a second entry before exit', () => expect(gateError({ ...ana, inside: true }, 'qr', 'in')).toContain('deja în interior'));
  it('allows QR without facial consent', () => expect(identify({ ...ana, consent: false, enrolled: false }, 'qr')).toBeNull());
  it('allows NFC without facial consent', () => expect(identify({ ...ana, consent: false, enrolled: false }, 'nfc')).toBeNull());
  it('refuses facial identity after withdrawal', () => expect(identify({ ...ana, consent: false, enrolled: false }, 'face')).toContain('nu este activă'));
  it('requests a fallback on uncertain identity', () => expect(identify(ana, 'face', true)).toContain('Folosește QR sau brățara'));
  it('requires both confirmation and second factor to block', () => { expect(canBlockBracelet(true, '1234')).toBe(true); expect(canBlockBracelet(false, '1234')).toBe(false); expect(canBlockBracelet(true, '9999')).toBe(false); });
  it('ends kiosk sessions after 60 seconds of inactivity', () => expect(KIOSK_TIMEOUT_MS).toBe(60000));
  it('gives Mihai equivalent alternatives without facial consent', () => { const mihai = demoParticipants.find(p => p.id === 'mihai'); expect(mihai?.consent).toBe(false); if (!mihai) throw new Error('Missing demo participant'); expect(identify(mihai, 'nfc')).toBeNull(); expect(identify(mihai, 'qr')).toBeNull(); });
});
