import { describe, expect, it } from 'vitest';
import { canTransition, InvalidTransitionError, transition } from './order.js';
import type { OrderEvent } from './types.js';
import { order } from './fixtures.js';

const run = (events: OrderEvent[]) => events.reduce((o, e) => transition(o, e), order({ status: 'scheduled' }));

describe('order state machine', () => {
  it('happy path: remind → confirm → stock → pay → ship → deliver', () => {
    expect(run(['remind', 'confirm', 'stock_confirm', 'charge', 'pay', 'ship', 'deliver']).status).toBe('delivered');
  });

  it('over budget: invoice then paid', () => {
    expect(run(['remind', 'confirm', 'stock_confirm', 'invoice', 'pay']).status).toBe('paid');
  });

  it('failed charge: retry goes through charging again, or another card via invoice', () => {
    expect(run(['confirm', 'stock_confirm', 'charge', 'fail', 'charge', 'pay']).status).toBe('paid');
    expect(run(['confirm', 'stock_confirm', 'charge', 'fail', 'invoice']).status).toBe('invoiced');
  });

  it('a saved-method charge is paid only via charging, and charging ends only in paid or failed', () => {
    expect(() => run(['confirm', 'stock_confirm', 'pay'])).toThrow(InvalidTransitionError);
    expect(() => run(['confirm', 'stock_confirm', 'charge', 'fail', 'pay'])).toThrow(InvalidTransitionError);
    for (const e of ['cancel', 'charge', 'invoice', 'refund'] as const) {
      expect(() => run(['confirm', 'stock_confirm', 'charge', e])).toThrow(InvalidTransitionError);
    }
  });

  it('refund after payment or delivery', () => {
    expect(run(['confirm', 'stock_confirm', 'charge', 'pay', 'refund']).status).toBe('refunded');
    expect(run(['confirm', 'stock_confirm', 'charge', 'pay', 'ship', 'deliver', 'refund']).status).toBe('refunded');
  });

  it('rejects paying before stock is confirmed and anything after a terminal status', () => {
    expect(() => run(['remind', 'pay'])).toThrow(InvalidTransitionError);
    expect(() => run(['confirm', 'pay'])).toThrow(InvalidTransitionError);
    expect(() => run(['skip', 'confirm'])).toThrow(InvalidTransitionError);
    expect(() => run(['cancel', 'remind'])).toThrow(/cannot 'remind' from status 'cancelled'/);
    expect(() => run(['confirm', 'stock_confirm', 'charge', 'pay', 'cancel'])).toThrow(InvalidTransitionError);
  });

  it('manual stock not confirmed in time → cancel without charge', () => {
    expect(run(['remind', 'confirm', 'cancel']).status).toBe('cancelled');
  });

  it('returns a new object', () => {
    const o = order({ status: 'scheduled' });
    const next = transition(o, 'remind');
    expect(o.status).toBe('scheduled');
    expect(next).not.toBe(o);
  });

  it('canTransition', () => {
    expect(canTransition('reminded', 'confirm')).toBe(true);
    expect(canTransition('paid', 'confirm')).toBe(false);
  });
});
