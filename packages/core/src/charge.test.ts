import { describe, expect, it } from 'vitest';
import { decideCharge, monthToDateSpent } from './charge.js';
import { food, litter, mandate, order, purchase } from './fixtures.js';

const confirmed = (extra = {}) => order({ status: 'stock_confirmed', ...extra });

describe('decideCharge', () => {
  it('confirmed, within both budgets, saved method → charge', () => {
    expect(decideCharge(confirmed(), mandate(), 0)).toEqual({ kind: 'charge_saved_method', total: 284_000 });
  });

  it('never charges an unconfirmed order', () => {
    for (const status of ['scheduled', 'reminded'] as const) {
      expect(decideCharge(order({ status }), mandate(), 0)).toEqual({ kind: 'hold', total: 284_000, reason: 'not_confirmed' });
    }
  });

  it('autoConfirm opt-in allows charging without an answer', () => {
    expect(decideCharge(order({ status: 'scheduled' }), mandate({ autoConfirm: true }), 0).kind).toBe('charge_saved_method');
  });

  it('inactive mandate holds', () => {
    for (const status of ['paused', 'cancelled', 'proposed'] as const) {
      expect(decideCharge(confirmed(), mandate({ status }), 0)).toMatchObject({ kind: 'hold', reason: 'mandate_inactive' });
    }
  });

  it('order budget boundary: equal charges, one kopeck over invoices', () => {
    expect(decideCharge(confirmed(), mandate({ budgetPerOrder: 284_000 }), 0).kind).toBe('charge_saved_method');
    expect(decideCharge(confirmed(), mandate({ budgetPerOrder: 283_999 }), 0)).toEqual({ kind: 'invoice', total: 284_000, reason: 'over_order_budget' });
  });

  it('month budget boundary: equal charges, one kopeck over invoices', () => {
    expect(decideCharge(confirmed(), mandate(), 600_000 - 284_000).kind).toBe('charge_saved_method');
    expect(decideCharge(confirmed(), mandate(), 600_000 - 284_000 + 1)).toMatchObject({ kind: 'invoice', reason: 'over_month_budget' });
  });

  it('no saved method → invoice', () => {
    expect(decideCharge(confirmed(), mandate({ paymentMethodId: null }), 0)).toMatchObject({ kind: 'invoice', reason: 'no_saved_method' });
  });

  it('item outside the mandate → invoice', () => {
    const items = [...order().items, { productId: food.id, qty: 1, price: food.price }];
    const o = confirmed({ items, total: 284_000 + food.price });
    expect(decideCharge(o, mandate({ budgetPerOrder: 1_000_000 }), 0)).toMatchObject({ kind: 'invoice', reason: 'new_item' });
  });

  it('retry after a failed charge is allowed', () => {
    expect(decideCharge(confirmed({ status: 'failed' }), mandate(), 0).kind).toBe('charge_saved_method');
  });

  it('throws on paid orders, foreign mandates and totals that do not match items', () => {
    expect(() => decideCharge(confirmed({ status: 'paid' }), mandate(), 0)).toThrow(/nothing to charge/);
    expect(() => decideCharge(confirmed({ mandateId: 'other' }), mandate(), 0)).toThrow(/does not belong/);
    expect(() => decideCharge(confirmed({ total: 100 }), mandate(), 0)).toThrow(/does not match/);
    expect(() => decideCharge(confirmed({ total: 284_000.5 }), mandate(), 0)).toThrow(/does not match/);
  });
});

describe('monthToDateSpent', () => {
  const m = mandate();
  const at = (iso: string, extra = {}) => purchase(new Date(iso), [[litter, 1]], { source: 'mandate', ...extra });

  it('sums mandate charges of this buyer and shop in the current month', () => {
    const list = [
      at('2026-12-02T10:00:00Z'),
      at('2026-12-05T10:00:00Z'),
      at('2026-12-03T10:00:00Z', { source: 'storefront' }),
      at('2026-12-03T10:00:00Z', { buyerId: 'other' }),
      at('2026-12-03T10:00:00Z', { shopId: 'other' }),
      at('2026-12-20T10:00:00Z'), // future
    ];
    expect(monthToDateSpent(list, m, new Date('2026-12-10T00:00:00Z'))).toBe(2 * litter.price);
  });

  it('month rollover follows Moscow time', () => {
    // 30 Nov 22:00 UTC = 1 Dec 01:00 MSK → December.
    const list = [at('2026-11-30T20:00:00Z'), at('2026-11-30T22:00:00Z')];
    expect(monthToDateSpent(list, m, new Date('2026-12-01T12:00:00Z'))).toBe(litter.price);
    // On the last November evening (MSK) both count as November.
    expect(monthToDateSpent([at('2026-11-30T20:00:00Z')], m, new Date('2026-11-30T20:30:00Z'))).toBe(litter.price);
    // New month starts from zero.
    expect(monthToDateSpent(list, m, new Date('2027-01-01T00:00:00Z'))).toBe(0);
  });

  it('year rollover: December charges do not count in January', () => {
    expect(monthToDateSpent([at('2026-12-31T10:00:00Z')], m, new Date('2027-01-05T10:00:00Z'))).toBe(0);
  });
});
