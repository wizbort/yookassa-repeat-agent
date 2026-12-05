import type { Order, OrderEvent, OrderStatus } from './types.js';

// Happy path: scheduled → reminded → confirmed → stock_confirmed → charging → paid → delivering → delivered.
// A saved-method charge always goes through 'charging' (claimed before create_payment) and ends paid | failed.
// Over budget: stock_confirmed → invoiced → paid (buyer pays the link). Failed: → charging (retry) | invoiced (other card).
const TRANSITIONS: Record<OrderStatus, Partial<Record<OrderEvent, OrderStatus>>> = {
  scheduled: { remind: 'reminded', confirm: 'confirmed', reschedule: 'scheduled', skip: 'skipped', cancel: 'cancelled' },
  reminded: { confirm: 'confirmed', reschedule: 'scheduled', skip: 'skipped', cancel: 'cancelled' },
  confirmed: { stock_confirm: 'stock_confirmed', cancel: 'cancelled' },
  stock_confirmed: { charge: 'charging', invoice: 'invoiced', cancel: 'cancelled' },
  charging: { pay: 'paid', fail: 'failed' },
  invoiced: { pay: 'paid', cancel: 'cancelled' },
  failed: { charge: 'charging', invoice: 'invoiced', cancel: 'cancelled' },
  paid: { ship: 'delivering', refund: 'refunded' },
  delivering: { deliver: 'delivered', refund: 'refunded' },
  delivered: { refund: 'refunded' },
  skipped: {},
  cancelled: {},
  refunded: {},
};

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: OrderStatus,
    readonly event: OrderEvent,
  ) {
    super(`Order cannot '${event}' from status '${from}'`);
    this.name = 'InvalidTransitionError';
  }
}

export function canTransition(status: OrderStatus, event: OrderEvent): boolean {
  return TRANSITIONS[status][event] !== undefined;
}

/** Returns a new order in the next status; throws InvalidTransitionError for an invalid event. */
export function transition(order: Order, event: OrderEvent): Order {
  const next = TRANSITIONS[order.status][event];
  if (!next) throw new InvalidTransitionError(order.status, event);
  return { ...order, status: next };
}
