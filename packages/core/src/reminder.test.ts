import { describe, expect, it } from 'vitest';
import { InvalidTransitionError } from './order.js';
import { applyNoAnswer, applyReminderAction, RATE_FACTORS } from './reminder.js';
import { day, estimate, mandate, order } from './fixtures.js';

const now = day(17); // reminder 3 days before delivery on day 20

describe('applyReminderAction', () => {
  it('confirm: order confirmed, nothing else changes', () => {
    const r = applyReminderAction(order(), mandate(), estimate(0.25), 'confirm', now);
    expect(r.order.status).toBe('confirmed');
    expect(r.estimate.unitsPerDay).toBe(0.25);
    expect(r.events.map((e) => e.type)).toEqual(['reminder_answered', 'order_confirmed']);
    expect(r.events[0]).toMatchObject({ actor: 'buyer', payload: { action: 'confirm', orderId: 'o1' } });
  });

  it('earlier: rate up, delivery 2 days sooner, interval shorter, still awaiting confirmation', () => {
    const r = applyReminderAction(order(), mandate(), estimate(0.25), 'earlier', now);
    expect(r.estimate.unitsPerDay).toBeCloseTo(0.25 * RATE_FACTORS.earlier);
    expect(r.order.scheduledFor).toBe(day(18).toISOString());
    expect(r.order.status).toBe('reminded');
    expect(r.mandate.nextOrderAt).toBe(day(18).toISOString());
    expect(r.mandate.intervalDays).toBe(18); // 21 / 1.15
    expect(r.events.map((e) => e.type)).toContain('consumption_adjusted');
  });

  it('earlier never goes before tomorrow', () => {
    const r = applyReminderAction(order({ scheduledFor: day(18).toISOString() }), mandate(), estimate(0.25), 'earlier', now);
    expect(r.order.scheduledFor).toBe(day(18).toISOString());
  });

  it('postpone: rate down, delivery later, reminder will be sent again', () => {
    const r = applyReminderAction(order(), mandate(), estimate(0.25), 'postpone', now, { postponeDays: 5 });
    expect(r.estimate.unitsPerDay).toBeCloseTo(0.25 * RATE_FACTORS.postpone);
    expect(r.order.status).toBe('scheduled');
    expect(r.order.remindedAt).toBeNull();
    expect(r.order.scheduledFor).toBe(day(25).toISOString());
    expect(r.mandate.nextOrderAt).toBe(day(25).toISOString());
  });

  it('skip: rate down, order skipped, next order one (longer) interval later', () => {
    const r = applyReminderAction(order(), mandate(), estimate(0.25), 'skip', now);
    expect(r.estimate.unitsPerDay).toBeCloseTo(0.2);
    expect(r.order.status).toBe('skipped');
    expect(r.mandate.intervalDays).toBe(26); // 21 / 0.8
    expect(r.mandate.nextOrderAt).toBe(day(46).toISOString());
  });

  it('cancel_mandate: mandate cancelled, unpaid order cancelled', () => {
    const r = applyReminderAction(order(), mandate(), estimate(0.25), 'cancel_mandate', now);
    expect(r.mandate.status).toBe('cancelled');
    expect(r.mandate.nextOrderAt).toBeNull();
    expect(r.order.status).toBe('cancelled');
  });

  it('cancel_mandate keeps a paid order (refund is a separate step)', () => {
    const r = applyReminderAction(order({ status: 'paid' }), mandate(), estimate(0.25), 'cancel_mandate', now);
    expect(r.order.status).toBe('paid');
    expect(r.mandate.status).toBe('cancelled');
  });

  it('edit_cart only logs the request', () => {
    const r = applyReminderAction(order(), mandate(), estimate(0.25), 'edit_cart', now);
    expect(r.order).toEqual(order());
    expect(r.events.map((e) => e.type)).toEqual(['reminder_answered', 'cart_edit_requested']);
  });

  it('answers on a processed order are rejected', () => {
    for (const action of ['confirm', 'earlier', 'postpone', 'skip'] as const) {
      expect(() => applyReminderAction(order({ status: 'paid' }), mandate(), estimate(0.25), action, now)).toThrow(InvalidTransitionError);
    }
  });

  it('does not mutate inputs', () => {
    const o = order();
    const m = mandate();
    const e = estimate(0.25);
    applyReminderAction(o, m, e, 'skip', now);
    expect(o).toEqual(order());
    expect(m).toEqual(mandate());
    expect(e).toEqual(estimate(0.25));
  });
});

describe('applyNoAnswer', () => {
  it('first silence: no charge, next slot, reminder again', () => {
    const r = applyNoAnswer(order(), mandate(), day(19));
    expect(r.order.status).toBe('reminded');
    expect(r.order.missedReminders).toBe(1);
    expect(r.order.scheduledFor).toBe(day(21).toISOString());
    expect(r.mandate.nextOrderAt).toBe(day(21).toISOString());
  });

  it('second silence skips the cycle without touching the rate', () => {
    const first = applyNoAnswer(order(), mandate(), day(19));
    const second = applyNoAnswer(first.order, first.mandate, day(20));
    expect(second.order.status).toBe('skipped');
    expect(second.order.missedReminders).toBe(2);
    expect(second.mandate.nextOrderAt).toBe(day(42).toISOString()); // day 21 + 21
    expect(second.events.map((e) => e.type)).toEqual(['reminder_unanswered', 'order_skipped']);
  });

  it('rejects an order that is already confirmed', () => {
    expect(() => applyNoAnswer(order({ status: 'confirmed' }), mandate(), day(19))).toThrow(InvalidTransitionError);
  });
});
