import { describe, expect, it } from 'vitest';
import { MAX_TOP_UP, planPayment, planTopUp, TOP_UP_PRESETS } from './wallet';

describe('wallet rules', () => {
  it('tops up by whole lei within the limit', () => {
    expect(planTopUp(150, 50)).toEqual({ ok: true, balanceAfter: 200 });
    for (const preset of TOP_UP_PRESETS) expect(planTopUp(0, preset)).toEqual({ ok: true, balanceAfter: preset });
  });

  it('rejects invalid top-up amounts', () => {
    for (const bad of [0, -5, 12.5, MAX_TOP_UP + 1, Number.NaN]) expect(planTopUp(100, bad)).toEqual({ ok: false, reason: 'INVALID_AMOUNT' });
  });

  it('pays only when the balance covers the amount: 150 → 127', () => {
    expect(planPayment({ balance: 150, bracelet_status: 'ACTIVE' }, 23, 'face')).toEqual({ ok: true, balanceAfter: 127 });
    expect(planPayment({ balance: 10, bracelet_status: 'ACTIVE' }, 23, 'qr')).toEqual({ ok: false, reason: 'INSUFFICIENT_FUNDS', balanceAfter: 10 });
  });

  it('a blocked bracelet rejects bracelet payments but not face or QR', () => {
    const blocked = { balance: 150, bracelet_status: 'BLOCKED' };
    expect(planPayment(blocked, 15, 'nfc')).toEqual({ ok: false, reason: 'BRACELET_BLOCKED', balanceAfter: 150 });
    expect(planPayment(blocked, 15, 'face')).toEqual({ ok: true, balanceAfter: 135 });
    expect(planPayment(blocked, 15, 'qr')).toEqual({ ok: true, balanceAfter: 135 });
  });

  it('rejects invalid payment amounts without touching the balance', () => {
    expect(planPayment({ balance: 150, bracelet_status: 'ACTIVE' }, 0, 'qr')).toEqual({ ok: false, reason: 'INVALID_AMOUNT' });
  });
});
