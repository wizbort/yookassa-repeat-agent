import { addDays } from './consumption.js';
import { canTransition, InvalidTransitionError, transition } from './order.js';
import type { ConsumptionEstimate, EventLog, Mandate, Order, ReminderAction } from './types.js';

/** How a buyer answer scales the consumption rate. */
export const RATE_FACTORS = { earlier: 1.15, postpone: 0.9, skip: 0.8 } as const;
/** Used when a mandate has no intervalDays yet. */
const FALLBACK_INTERVAL_DAYS = 14;

export interface ReminderOptions {
  /** «Перенести» moves delivery by this many days. Default 3. */
  postponeDays?: number;
  /** «Раньше» moves delivery this many days sooner (not sooner than tomorrow). Default 2. */
  earlierDays?: number;
}

export interface ReminderResult {
  order: Order;
  mandate: Mandate;
  estimate: ConsumptionEstimate;
  events: EventLog[];
}

const event = (now: Date, actor: EventLog['actor'], type: string, payload: Record<string, unknown>): EventLog => ({
  id: `${type}:${String(payload.orderId ?? payload.mandateId)}:${now.toISOString()}`,
  at: now.toISOString(),
  actor,
  type,
  payload,
});

/** Buyer answer to a reminder → new order, mandate and estimate, plus audit events. Never charges. */
export function applyReminderAction(
  order: Order,
  mandate: Mandate,
  estimate: ConsumptionEstimate,
  action: ReminderAction,
  now: Date,
  opts: ReminderOptions = {},
): ReminderResult {
  const ids = { orderId: order.id, mandateId: mandate.id };
  const events = [event(now, 'buyer', 'reminder_answered', { ...ids, action })];
  const scheduled = new Date(order.scheduledFor);

  const adjust = (factor: number) => {
    const next = { ...estimate, unitsPerDay: estimate.unitsPerDay * factor, updatedAt: now.toISOString() };
    events.push(event(now, 'agent', 'consumption_adjusted', { ...ids, productKey: estimate.productKey, from: estimate.unitsPerDay, to: next.unitsPerDay }));
    const intervalDays = mandate.intervalDays && Math.max(1, Math.round(mandate.intervalDays / factor));
    return { next, intervalDays };
  };
  const reschedule = (o: Order, to: Date): Order => {
    events.push(event(now, 'agent', 'order_rescheduled', { ...ids, from: o.scheduledFor, to: to.toISOString() }));
    return { ...o, scheduledFor: to.toISOString() };
  };

  switch (action) {
    case 'confirm': {
      events.push(event(now, 'buyer', 'order_confirmed', ids));
      return { order: transition(order, 'confirm'), mandate, estimate, events };
    }
    case 'earlier': {
      if (!canTransition(order.status, 'reschedule')) throw new InvalidTransitionError(order.status, 'reschedule');
      const { next, intervalDays } = adjust(RATE_FACTORS.earlier);
      const tomorrow = addDays(now, 1);
      const target = addDays(scheduled, -(opts.earlierDays ?? 2));
      const to = target > tomorrow ? target : tomorrow < scheduled ? tomorrow : scheduled;
      const nextOrder = reschedule(order, to);
      return { order: nextOrder, mandate: { ...mandate, intervalDays, nextOrderAt: nextOrder.scheduledFor }, estimate: next, events };
    }
    case 'postpone': {
      const moved = transition(order, 'reschedule');
      const { next, intervalDays } = adjust(RATE_FACTORS.postpone);
      const nextOrder = reschedule(moved, addDays(scheduled, opts.postponeDays ?? 3));
      return { order: nextOrder, mandate: { ...mandate, intervalDays, nextOrderAt: nextOrder.scheduledFor }, estimate: next, events };
    }
    case 'skip': {
      const skipped = transition(order, 'skip');
      const { next, intervalDays } = adjust(RATE_FACTORS.skip);
      const nextOrderAt = addDays(scheduled, intervalDays ?? FALLBACK_INTERVAL_DAYS).toISOString();
      events.push(event(now, 'agent', 'order_skipped', { ...ids, nextOrderAt }));
      return { order: skipped, mandate: { ...mandate, intervalDays, nextOrderAt }, estimate: next, events };
    }
    case 'edit_cart': {
      events.push(event(now, 'buyer', 'cart_edit_requested', ids));
      return { order, mandate, estimate, events };
    }
    case 'cancel_mandate': {
      events.push(event(now, 'buyer', 'mandate_cancelled', ids));
      // A paid order stays as is: money goes back only through an explicit refund.
      const nextOrder = canTransition(order.status, 'cancel') ? transition(order, 'cancel') : order;
      return { order: nextOrder, mandate: { ...mandate, status: 'cancelled', nextOrderAt: null }, estimate, events };
    }
  }
}

export interface NoAnswerResult {
  order: Order;
  mandate: Mandate;
  events: EventLog[];
}

/**
 * Reminder deadline passed without an answer. First silence: no charge, delivery moves to the
 * next slot and the reminder is sent again. Second silence: the cycle is skipped. Rate unchanged.
 */
export function applyNoAnswer(order: Order, mandate: Mandate, now: Date, opts: { nextSlotDays?: number } = {}): NoAnswerResult {
  if (!canTransition(order.status, 'skip')) throw new InvalidTransitionError(order.status, 'skip');
  const ids = { orderId: order.id, mandateId: mandate.id };
  const missedReminders = (order.missedReminders ?? 0) + 1;
  const events = [event(now, 'system', 'reminder_unanswered', { ...ids, missedReminders })];

  if (missedReminders < 2) {
    const scheduledFor = addDays(new Date(order.scheduledFor), opts.nextSlotDays ?? 1).toISOString();
    events.push(event(now, 'agent', 'order_rescheduled', { ...ids, from: order.scheduledFor, to: scheduledFor }));
    return { order: { ...order, missedReminders, scheduledFor }, mandate: { ...mandate, nextOrderAt: scheduledFor }, events };
  }
  const nextOrderAt = addDays(new Date(order.scheduledFor), mandate.intervalDays ?? FALLBACK_INTERVAL_DAYS).toISOString();
  events.push(event(now, 'agent', 'order_skipped', { ...ids, nextOrderAt }));
  return { order: { ...transition(order, 'skip'), missedReminders }, mandate: { ...mandate, nextOrderAt }, events };
}
