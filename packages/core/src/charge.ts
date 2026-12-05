import type { ChargeDecision, IsoDate, Kopecks, Mandate, Order, OrderStatus } from './types.js';

/** Statuses that may still lead to money; 'failed' is the retry. 'charging' is excluded: a charge is in flight. */
const OPEN: ReadonlySet<OrderStatus> = new Set(['scheduled', 'reminded', 'confirmed', 'stock_confirmed', 'failed']);
const UNANSWERED: ReadonlySet<OrderStatus> = new Set(['scheduled', 'reminded']);
/** Saved-method charge and invoice both start only after stock is confirmed. */
const READY: ReadonlySet<OrderStatus> = new Set(['stock_confirmed', 'failed']);

/**
 * Charge the saved method only when the buyer confirmed (or opted into autoConfirm), the shop confirmed
 * stock, the order holds only mandate items and fits both budgets (equality fits). Otherwise an invoice
 * link or a hold. Throws on a mismatched, in-flight, already processed or inconsistent order: money
 * paths fail loudly. `now` is part of the pinned signature; the decision does not depend on it yet.
 */
export function decideCharge(order: Order, mandate: Mandate, monthToDate: Kopecks, _now: Date): ChargeDecision {
  if (order.mandateId !== mandate.id) throw new Error(`Order ${order.id} does not belong to mandate ${mandate.id}`);
  if (!OPEN.has(order.status)) throw new Error(`Order ${order.id} is '${order.status}', nothing to charge`);
  if (order.items.some((i) => !Number.isInteger(i.qty) || i.qty < 1 || !Number.isInteger(i.price) || i.price < 0)) {
    throw new Error(`Order ${order.id} has an item with invalid qty or price`);
  }
  const sum = order.items.reduce((s, i) => s + i.price * i.qty, 0);
  if (order.total <= 0 || order.total !== sum) throw new Error(`Order ${order.id} total ${order.total} does not match its items (${sum})`);
  const total = order.total;

  if (mandate.status !== 'active') return { kind: 'hold', total, reason: 'mandate_inactive' };
  if (UNANSWERED.has(order.status) && !mandate.autoConfirm) return { kind: 'hold', total, reason: 'not_confirmed' };
  if (!READY.has(order.status)) return { kind: 'hold', total, reason: 'awaiting_stock' };
  if (!mandate.paymentMethodId) return { kind: 'invoice', total, reason: 'no_saved_method' };
  const allowed = new Set(mandate.items.map((i) => i.productId));
  if (order.items.some((i) => !allowed.has(i.productId))) return { kind: 'invoice', total, reason: 'new_item' };
  if (total > mandate.budgetPerOrder) return { kind: 'invoice', total, reason: 'over_order_budget' };
  if (monthToDate + total > mandate.budgetPerMonth) return { kind: 'invoice', total, reason: 'over_month_budget' };
  return { kind: 'charge_saved_method', total };
}

/** Europe/Moscow is UTC+3 all year (no DST since 2014). */
const MSK_OFFSET_MS = 3 * 3_600_000;
const mskMonth = (d: Date): number => {
  const m = new Date(d.getTime() + MSK_OFFSET_MS);
  return m.getUTCFullYear() * 12 + m.getUTCMonth();
};

export interface MoneyEntry {
  kind: 'paid' | 'refund';
  /** Positive kopecks for both kinds. */
  amount: Kopecks;
  at: IsoDate;
}

/**
 * Month-to-date for the budget: paid orders − refunds in the current Moscow calendar month, up to `now`.
 * Pass the entries of one mandate (or whatever the budget covers); filtering is the caller's.
 */
export function monthToDateSpent(entries: MoneyEntry[], now: Date): Kopecks {
  const month = mskMonth(now);
  return entries
    .filter((e) => {
      const at = new Date(e.at);
      return at <= now && mskMonth(at) === month;
    })
    .reduce((s, e) => s + (e.kind === 'refund' ? -e.amount : e.amount), 0);
}
