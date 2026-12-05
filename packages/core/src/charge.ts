import type { ChargeDecision, Kopecks, Mandate, Order, OrderStatus, Purchase } from './types.js';

/** Statuses from which money may still be taken; 'failed' is the single retry. */
const CHARGEABLE: ReadonlySet<OrderStatus> = new Set(['scheduled', 'reminded', 'confirmed', 'stock_confirmed', 'failed']);
const CONFIRMED: ReadonlySet<OrderStatus> = new Set(['confirmed', 'stock_confirmed', 'failed']);

/**
 * Charge the saved method only when the buyer confirmed (or opted into autoConfirm), the order
 * holds only mandate items and fits both budgets (equality fits). Otherwise an invoice link or a hold.
 * Throws on a mismatched, already processed or inconsistent order: money paths fail loudly.
 */
export function decideCharge(order: Order, mandate: Mandate, monthToDateSpent: Kopecks): ChargeDecision {
  if (order.mandateId !== mandate.id) throw new Error(`Order ${order.id} does not belong to mandate ${mandate.id}`);
  if (!CHARGEABLE.has(order.status)) throw new Error(`Order ${order.id} is '${order.status}', nothing to charge`);
  const sum = order.items.reduce((s, i) => s + i.price * i.qty, 0);
  if (!Number.isInteger(order.total) || order.total <= 0 || order.total !== sum) {
    throw new Error(`Order ${order.id} total ${order.total} does not match its items (${sum})`);
  }
  const total = order.total;

  if (mandate.status !== 'active') return { kind: 'hold', total, reason: 'mandate_inactive' };
  if (!CONFIRMED.has(order.status) && !mandate.autoConfirm) return { kind: 'hold', total, reason: 'not_confirmed' };
  if (!mandate.paymentMethodId) return { kind: 'invoice', total, reason: 'no_saved_method' };
  const allowed = new Set(mandate.items.map((i) => i.productId));
  if (order.items.some((i) => !allowed.has(i.productId))) return { kind: 'invoice', total, reason: 'new_item' };
  if (total > mandate.budgetPerOrder) return { kind: 'invoice', total, reason: 'over_order_budget' };
  if (monthToDateSpent + total > mandate.budgetPerMonth) return { kind: 'invoice', total, reason: 'over_month_budget' };
  return { kind: 'charge_saved_method', total };
}

/** UTC+3: budget months follow Moscow calendar months. */
const MSK_OFFSET_MS = 3 * 3_600_000;
const mskMonth = (d: Date): number => {
  const m = new Date(d.getTime() + MSK_OFFSET_MS);
  return m.getUTCFullYear() * 12 + m.getUTCMonth();
};

/** Sum of mandate charges for this buyer and shop in the current Moscow calendar month, up to `now`. */
export function monthToDateSpent(purchases: Purchase[], mandate: Pick<Mandate, 'buyerId' | 'shopId'>, now: Date): Kopecks {
  const month = mskMonth(now);
  return purchases
    .filter((p) => p.source === 'mandate' && p.buyerId === mandate.buyerId && p.shopId === mandate.shopId)
    .filter((p) => {
      const at = new Date(p.paidAt);
      return at <= now && mskMonth(at) === month;
    })
    .reduce((s, p) => s + p.total, 0);
}
