// Deterministic stand-in for packages/core (same rules as ARCHITECTURE.md «Core rules»).
import type { ChargeDecision, ConsumptionEstimate, OrderStatus, PackSize, ReminderAction } from '@regulyar/core';
import type { HistoryPoint, OrderEvent } from '../ports.ts';

const DAY = 86_400_000;
const ALPHA = 0.5;
const addDays = (iso: string, d: number) => new Date(Date.parse(iso) + d * DAY).toISOString();

export function estimateConsumption(i: {
  buyerId: string;
  productKey: string;
  history: HistoryPoint[];
  prev?: ConsumptionEstimate | null;
  typicalUnitsPerDay?: number | null;
  now: string;
}): ConsumptionEstimate | null {
  const h = [...i.history].sort((a, b) => a.at.localeCompare(b.at));
  let rate: number | null = null;
  for (let k = 1; k < h.length; k++) {
    const days = Math.max(1, (Date.parse(h[k].at) - Date.parse(h[k - 1].at)) / DAY);
    const r = h[k - 1].units / days; // what was bought last time lasted until this purchase
    rate = rate === null ? r : ALPHA * r + (1 - ALPHA) * rate;
  }
  if (rate === null) {
    if (!i.typicalUnitsPerDay) return null;
    rate = i.typicalUnitsPerDay;
  }
  return {
    buyerId: i.buyerId,
    productKey: i.productKey,
    unitsPerDay: rate,
    confidence: Math.min(0.95, 0.3 + 0.2 * Math.max(0, h.length - 1)),
    basedOn: h.length,
    updatedAt: i.now,
  };
}

export function planNextOrder(i: { estimate: ConsumptionEstimate; lastPurchaseAt: string; lastUnits: number; bufferDays?: number }) {
  const intervalDays = i.lastUnits / i.estimate.unitsPerDay;
  const runOutAt = addDays(i.lastPurchaseAt, intervalDays);
  const buffer = i.bufferDays ?? Math.min(3, Math.max(1, Math.round(intervalDays * 0.1)));
  return { nextOrderAt: addDays(runOutAt, -buffer), runOutAt, intervalDays };
}

export function shouldOfferMandate(i: { purchasesOfKey: number; hasMandate: boolean; typicalUnitsPerDay?: number | null }) {
  return !i.hasMandate && (i.purchasesOfKey >= 2 || (i.purchasesOfKey >= 1 && !!i.typicalUnitsPerDay));
}

const roundUp = (kop: number, step: number) => Math.ceil(kop / step) * step;

export function buildOffer(i: {
  estimate: ConsumptionEstimate;
  items: { price: number; qty: number }[];
  lastPurchaseAt: string;
  lastUnits: number;
}) {
  const plan = planNextOrder(i);
  const total = i.items.reduce((s, x) => s + x.price * x.qty, 0);
  // headroom for price changes; month budget covers the orders that fit in 30 days
  const budgetPerOrder = roundUp(total * 1.2, 50_000);
  const perMonth = Math.max(1, Math.ceil(30 / plan.intervalDays));
  return { ...plan, budgetPerOrder, budgetPerMonth: roundUp(budgetPerOrder * perMonth, 100_000) };
}

const RATE: Partial<Record<ReminderAction, number>> = { earlier: 1.15, postpone: 0.85, skip: 0.9 };

export function applyReminderAction(i: {
  estimate: ConsumptionEstimate;
  action: ReminderAction;
  scheduledFor: string;
  intervalDays: number;
  now: string;
}) {
  const f = RATE[i.action] ?? 1;
  const estimate = { ...i.estimate, unitsPerDay: i.estimate.unitsPerDay * f, updatedAt: i.now };
  const intervalDays = i.intervalDays / f;
  const shift = intervalDays - i.intervalDays;
  let scheduledFor: string | null = i.scheduledFor;
  if (i.action === 'earlier') {
    const sooner = addDays(i.scheduledFor, Math.min(-1, shift));
    scheduledFor = sooner < addDays(i.now, 1) ? addDays(i.now, 1) : sooner;
  } else if (i.action === 'postpone') scheduledFor = addDays(i.scheduledFor, Math.max(3, shift));
  else if (i.action === 'skip') scheduledFor = addDays(i.scheduledFor, intervalDays);
  else if (i.action === 'cancel_mandate') scheduledFor = null;
  return { estimate, scheduledFor, intervalDays };
}

export function decideCharge(i: {
  total: number;
  budgetPerOrder: number;
  budgetPerMonth: number;
  monthToDate: number;
  hasSavedMethod: boolean;
  hasNewItem: boolean;
}): ChargeDecision {
  if (!i.hasSavedMethod) return { kind: 'invoice', total: i.total, reason: 'no_saved_method' };
  if (i.hasNewItem) return { kind: 'invoice', total: i.total, reason: 'new_item' };
  if (i.total > i.budgetPerOrder) return { kind: 'invoice', total: i.total, reason: 'over_order_budget' };
  if (i.monthToDate + i.total > i.budgetPerMonth) return { kind: 'invoice', total: i.total, reason: 'over_month_budget' };
  return { kind: 'charge_saved_method', total: i.total };
}

const inBase = (p: PackSize | null) => (!p ? 1 : p.unit === 'g' ? p.value / 1000 : p.value);

export function recalcAfterSubstitution(i: {
  estimate: ConsumptionEstimate;
  oldPack: PackSize | null;
  newPack: PackSize | null;
  qty: number;
  from: string;
}) {
  // estimate is in old pack units; convert the new pack into them
  const units = (i.qty * inBase(i.newPack)) / inBase(i.oldPack);
  const intervalDays = units / i.estimate.unitsPerDay;
  return { nextOrderAt: addDays(i.from, intervalDays), intervalDays };
}

export function forecastDemand(i: {
  lines: { productId: string; title: string; qty: number; price: number; at: string }[];
  from: string;
  days: number;
}) {
  const until = addDays(i.from, i.days);
  const by = new Map<string, { productId: string; title: string; qty: number; revenue: number }>();
  for (const l of i.lines) {
    if (l.at < i.from || l.at > until) continue;
    const e = by.get(l.productId) ?? { productId: l.productId, title: l.title, qty: 0, revenue: 0 };
    e.qty += l.qty;
    e.revenue += l.qty * l.price;
    by.set(l.productId, e);
  }
  const byProduct = [...by.values()].sort((a, b) => b.revenue - a.revenue);
  return { byProduct, revenue: byProduct.reduce((s, p) => s + p.revenue, 0) };
}

const T: Record<string, Partial<Record<OrderEvent, OrderStatus>>> = {
  scheduled: { remind: 'reminded', confirm: 'confirmed', skip: 'skipped', cancel: 'cancelled', reschedule: 'scheduled' },
  reminded: { confirm: 'confirmed', skip: 'skipped', cancel: 'cancelled', reschedule: 'reminded', remind: 'reminded' },
  confirmed: { stock_ok: 'stock_confirmed', stock_fail: 'cancelled', cancel: 'cancelled' },
  stock_confirmed: { pay_ok: 'paid', pay_fail: 'failed', invoice: 'invoiced', cancel: 'cancelled' },
  invoiced: { pay_ok: 'paid', cancel: 'cancelled' },
  failed: { confirm: 'stock_confirmed', invoice: 'invoiced', cancel: 'cancelled' },
  paid: { ship: 'delivering', refund: 'refunded', cancel: 'refunded' },
  delivering: { deliver: 'delivered', refund: 'refunded' },
  delivered: { refund: 'refunded' },
};

export function transition(from: OrderStatus, event: OrderEvent): OrderStatus {
  const to = T[from]?.[event];
  if (!to) throw new Error(`order: ${event} is not allowed from ${from}`);
  return to;
}
