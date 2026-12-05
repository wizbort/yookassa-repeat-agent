import { describe, expect, it } from 'vitest';
import { decideCharge, monthToDateSpent, type MoneyEntry } from './charge.js';
import { day, food, mandate, order } from './fixtures.js';

const now = day(18);
const ready = (extra = {}) => order({ status: 'stock_confirmed', ...extra });

describe('decideCharge', () => {
  it('confirmed, stock confirmed, within both budgets, saved method → charge', () => {
    expect(decideCharge(ready(), mandate(), 0, now)).toEqual({ kind: 'charge_saved_method', total: 284_000 });
  });

  it('never charges an unconfirmed order', () => {
    for (const status of ['scheduled', 'reminded'] as const) {
      expect(decideCharge(order({ status }), mandate(), 0, now)).toEqual({ kind: 'hold', total: 284_000, reason: 'not_confirmed' });
    }
  });

  it('waits for stock confirmation, also with autoConfirm', () => {
    expect(decideCharge(order({ status: 'confirmed' }), mandate(), 0, now)).toMatchObject({ kind: 'hold', reason: 'awaiting_stock' });
    expect(decideCharge(order({ status: 'scheduled' }), mandate({ autoConfirm: true }), 0, now)).toMatchObject({ kind: 'hold', reason: 'awaiting_stock' });
  });

  it('inactive mandate holds', () => {
    for (const status of ['paused', 'cancelled', 'proposed'] as const) {
      expect(decideCharge(ready(), mandate({ status }), 0, now)).toMatchObject({ kind: 'hold', reason: 'mandate_inactive' });
    }
  });

  it('order budget boundary: equal charges, one kopeck over invoices', () => {
    expect(decideCharge(ready(), mandate({ budgetPerOrder: 284_000 }), 0, now).kind).toBe('charge_saved_method');
    expect(decideCharge(ready(), mandate({ budgetPerOrder: 283_999 }), 0, now)).toEqual({ kind: 'invoice', total: 284_000, reason: 'over_order_budget' });
  });

  it('month budget boundary: equal charges, one kopeck over invoices', () => {
    expect(decideCharge(ready(), mandate(), 600_000 - 284_000, now).kind).toBe('charge_saved_method');
    expect(decideCharge(ready(), mandate(), 600_000 - 284_000 + 1, now)).toMatchObject({ kind: 'invoice', reason: 'over_month_budget' });
  });

  it('no saved method → invoice', () => {
    expect(decideCharge(ready(), mandate({ paymentMethodId: null }), 0, now)).toMatchObject({ kind: 'invoice', reason: 'no_saved_method' });
  });

  it('item outside the mandate → invoice', () => {
    const items = [...order().items, { productId: food.id, qty: 1, price: food.price }];
    const o = ready({ items, total: 284_000 + food.price });
    expect(decideCharge(o, mandate({ budgetPerOrder: 1_000_000 }), 0, now)).toMatchObject({ kind: 'invoice', reason: 'new_item' });
  });

  it('retry after a failed charge is allowed', () => {
    expect(decideCharge(ready({ status: 'failed' }), mandate(), 0, now).kind).toBe('charge_saved_method');
  });

  it('throws on in-flight or processed orders, foreign mandates and inconsistent amounts', () => {
    for (const status of ['charging', 'paid', 'invoiced', 'refunded', 'skipped'] as const) {
      expect(() => decideCharge(ready({ status }), mandate(), 0, now)).toThrow(/nothing to charge/);
    }
    expect(() => decideCharge(ready({ mandateId: 'other' }), mandate(), 0, now)).toThrow(/does not belong/);
    expect(() => decideCharge(ready({ total: 100 }), mandate(), 0, now)).toThrow(/does not match/);
    const fractional = [{ ...order().items[0], qty: 1.5 }];
    expect(() => decideCharge(ready({ items: fractional, total: 213_000 }), mandate(), 0, now)).toThrow(/invalid qty/);
    const zero = [{ ...order().items[0], qty: 0 }];
    expect(() => decideCharge(ready({ items: zero, total: 0 }), mandate(), 0, now)).toThrow(/invalid qty/);
  });
});

describe('monthToDateSpent', () => {
  const paid = (at: string, amount = 100_000): MoneyEntry => ({ kind: 'paid', amount, at });
  const refund = (at: string, amount: number): MoneyEntry => ({ kind: 'refund', amount, at });

  it('paid − refunds in the current month, future entries ignored', () => {
    const list = [paid('2026-12-02T10:00:00Z'), paid('2026-12-05T10:00:00Z'), refund('2026-12-06T10:00:00Z', 30_000), paid('2026-12-20T10:00:00Z')];
    expect(monthToDateSpent(list, new Date('2026-12-10T00:00:00Z'))).toBe(170_000);
  });

  it('month rollover follows Moscow time', () => {
    // 30 Nov 20:00 UTC = 23:00 MSK (November); 30 Nov 22:00 UTC = 1 Dec 01:00 MSK (December).
    const list = [paid('2026-11-30T20:00:00Z'), paid('2026-11-30T22:00:00Z', 50_000)];
    expect(monthToDateSpent(list, new Date('2026-12-01T12:00:00Z'))).toBe(50_000);
    expect(monthToDateSpent(list, new Date('2026-11-30T20:30:00Z'))).toBe(100_000);
    expect(monthToDateSpent(list, new Date('2027-01-01T00:00:00Z'))).toBe(0);
  });

  it('a refund in a new month reduces that month, not the old one', () => {
    const list = [paid('2026-11-20T10:00:00Z'), refund('2026-12-02T10:00:00Z', 40_000)];
    expect(monthToDateSpent(list, new Date('2026-11-25T10:00:00Z'))).toBe(100_000);
    expect(monthToDateSpent(list, new Date('2026-12-05T10:00:00Z'))).toBe(-40_000);
  });

  it('year rollover: December charges do not count in January', () => {
    expect(monthToDateSpent([paid('2026-12-31T10:00:00Z')], new Date('2027-01-05T10:00:00Z'))).toBe(0);
  });
});
