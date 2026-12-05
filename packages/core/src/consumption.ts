import type { ConsumptionEstimate, Mandate, PackSize, Product, Purchase } from './types.js';

export const DAY_MS = 86_400_000;
/** The reminder goes out this many days before delivery. */
export const REMINDER_LEAD_DAYS = 3;
/** Purchases closer than this are one restock (e.g. a forgotten item re-ordered the same day). */
const SAME_FILL_DAYS = 0.5;
/** A repurchase before this share of the stock could be used is a top-up, not a run-out. */
const TOP_UP_SHARE = 0.5;

export const addDays = (d: Date, days: number): Date => new Date(d.getTime() + days * DAY_MS);
export const daysBetween = (a: Date, b: Date): number => (b.getTime() - a.getTime()) / DAY_MS;
const maxDate = (a: Date, b: Date): Date => (a > b ? a : b);

/** Units in one pack, in base measure: kg (g converted), l or pcs. No pack size = 1 unit. */
export function packUnits(pack: PackSize | null): number {
  if (!pack) return 1;
  return pack.unit === 'g' ? pack.value / 1000 : pack.value;
}

export function unitsOf(product: Product, qty: number): number {
  return packUnits(product.packSize) * qty;
}

/** Restock: all units of one product key bought at one moment. */
export interface Fill {
  at: Date;
  units: number;
}

interface FillGroup {
  buyerId: string;
  productKey: string;
  purchases: number;
  fills: Fill[];
}

/** Restocks per buyer and product key, oldest first; purchases after `until` ignored. */
export function groupFills(purchases: Purchase[], products: Product[], until?: Date): Map<string, FillGroup> {
  const byId = new Map(products.map((p) => [p.id, p]));
  const groups = new Map<string, FillGroup>();
  const sorted = [...purchases].sort((a, b) => Date.parse(a.paidAt) - Date.parse(b.paidAt));
  for (const purchase of sorted) {
    const at = new Date(purchase.paidAt);
    if (until && at > until) continue;
    const unitsByKey = new Map<string, number>();
    for (const item of purchase.items) {
      const product = byId.get(item.productId);
      if (!product || item.qty <= 0) continue;
      unitsByKey.set(product.normalizedKey, (unitsByKey.get(product.normalizedKey) ?? 0) + unitsOf(product, item.qty));
    }
    for (const [productKey, units] of unitsByKey) {
      const key = `${purchase.buyerId}|${productKey}`;
      let group = groups.get(key);
      if (!group) groups.set(key, (group = { buyerId: purchase.buyerId, productKey, purchases: 0, fills: [] }));
      group.purchases++;
      const last = group.fills.at(-1);
      if (last && daysBetween(last.at, at) < SAME_FILL_DAYS) last.units += units;
      else group.fills.push({ at, units });
    }
  }
  return groups;
}

export interface EstimateOptions {
  /** Smoothing factor for the newest interval, 0..1. Default 0.5. */
  alpha?: number;
  /** Shop-provided typical rate per product key (base units per day): seeds the estimate, allows one purchase. */
  typicalUnitsPerDay?: Record<string, number>;
}

/**
 * Units per day per buyer and product key. Each interval between restocks gives a rate
 * (units bought / days until the next restock), so 2 packs at once count as 2× units.
 * Rates are exponentially smoothed. An early repurchase (top-up) is merged into the
 * running interval instead of being read as a burst of consumption.
 */
export function estimateConsumption(
  purchases: Purchase[],
  products: Product[],
  now: Date,
  opts: EstimateOptions = {},
): ConsumptionEstimate[] {
  const alpha = opts.alpha ?? 0.5;
  const result: ConsumptionEstimate[] = [];
  for (const group of groupFills(purchases, products, now).values()) {
    const typical = opts.typicalUnitsPerDay?.[group.productKey];
    const { fills } = group;
    if (fills.length < 2 && !typical) continue;

    const span = fills.length > 1 ? daysBetween(fills[0].at, fills.at(-1)!.at) : 0;
    const pooled = span > 0 ? fills.slice(0, -1).reduce((s, f) => s + f.units, 0) / span : undefined;
    let rate = typical;
    const observed: number[] = [];
    let start = fills[0].at;
    let units = fills[0].units;
    for (const fill of fills.slice(1)) {
      const gap = daysBetween(start, fill.at);
      const reference = rate ?? pooled;
      if (reference !== undefined && gap * reference < TOP_UP_SHARE * units) {
        units += fill.units;
        continue;
      }
      const r = units / gap;
      observed.push(r);
      rate = rate === undefined ? r : alpha * r + (1 - alpha) * rate;
      start = fill.at;
      units = fill.units;
    }
    if (rate === undefined || rate <= 0) continue;

    result.push({
      buyerId: group.buyerId,
      productKey: group.productKey,
      unitsPerDay: rate,
      confidence: confidenceOf(observed),
      basedOn: group.purchases,
      updatedAt: now.toISOString(),
    });
  }
  return result;
}

/** More intervals and steadier rates → higher confidence. Typical rate only → 0.3. */
function confidenceOf(rates: number[]): number {
  if (rates.length === 0) return 0.3;
  const n = rates.length;
  const mean = rates.reduce((s, r) => s + r, 0) / n;
  const sd = Math.sqrt(rates.reduce((s, r) => s + (r - mean) ** 2, 0) / n);
  const cv = mean > 0 ? sd / mean : 1;
  return Math.round((n / (n + 1)) * (1 - Math.min(0.5, cv)) * 100) / 100;
}

/** Last purchase + units bought / units per day. */
export function predictRunOut(estimate: ConsumptionEstimate, lastPurchase: Date, unitsBought: number): Date {
  if (!(estimate.unitsPerDay > 0)) throw new RangeError('unitsPerDay must be positive');
  return addDays(lastPurchase, unitsBought / estimate.unitsPerDay);
}

export interface PlanOptions {
  /** Deliver this many days before the predicted run-out. Default 2. */
  safetyDays?: number;
  products: Product[];
  /** Buyer's purchase history; the last restock per key anchors the run-out. Without it, the mandate basket is assumed delivered at `now`. */
  purchases?: Purchase[];
  /** Items whose delivery dates are within this many days of the earliest ride in one delivery. Default 7. */
  mergeWindowDays?: number;
}

export interface OrderPlan {
  scheduledFor: Date;
  reminderAt: Date;
  /** Mandate items in this delivery; items due later wait for their own order. */
  items: { productId: string; qty: number }[];
}

/**
 * Next delivery for a mandate: per item, run-out minus safety days; the earliest date wins and
 * items due within the merge window join it. Never sooner than one day from now.
 */
export function planNextOrder(mandate: Mandate, estimates: ConsumptionEstimate[], now: Date, opts: PlanOptions): OrderPlan {
  const safetyDays = opts.safetyDays ?? 2;
  const mergeWindowDays = opts.mergeWindowDays ?? 7;
  const byId = new Map(opts.products.map((p) => [p.id, p]));
  const fills = groupFills(opts.purchases ?? [], opts.products, now);

  const due: { item: Mandate['items'][number]; at: Date | null }[] = mandate.items.map((item) => {
    const product = byId.get(item.productId);
    const estimate = product && estimates.find((e) => e.buyerId === mandate.buyerId && e.productKey === product.normalizedKey);
    if (!product || !estimate) return { item, at: null };
    const last = fills.get(`${mandate.buyerId}|${product.normalizedKey}`)?.fills.at(-1) ?? { at: now, units: unitsOf(product, item.qty) };
    return { item, at: addDays(predictRunOut(estimate, last.at, last.units), -safetyDays) };
  });
  const dated = due.filter((d) => d.at !== null).map((d) => d.at!.getTime());
  if (dated.length === 0) throw new Error(`No consumption estimate for items of mandate ${mandate.id}`);

  const earliest = Math.min(...dated);
  const scheduledFor = maxDate(new Date(earliest), addDays(now, 1));
  return {
    scheduledFor,
    reminderAt: maxDate(addDays(scheduledFor, -REMINDER_LEAD_DAYS), now),
    // Items without an estimate ride along with every delivery.
    items: due.filter((d) => d.at === null || daysBetween(new Date(earliest), d.at) <= mergeWindowDays).map((d) => d.item),
  };
}

/** Days one delivery of the mandate basket lasts: the item that runs out first. Undefined if no estimate matches. */
export function intervalFor(mandate: Mandate, estimates: ConsumptionEstimate[], products: Product[]): number | undefined {
  const byId = new Map(products.map((p) => [p.id, p]));
  const days = mandate.items.flatMap((item) => {
    const product = byId.get(item.productId);
    const estimate = product && estimates.find((e) => e.buyerId === mandate.buyerId && e.productKey === product.normalizedKey);
    return product && estimate ? [unitsOf(product, item.qty) / estimate.unitsPerDay] : [];
  });
  return days.length ? Math.min(...days) : undefined;
}

const dimension = (pack: PackSize): string => (pack.unit === 'g' ? 'kg' : pack.unit);

/** Days the substitute lasts at the current rate: «нет 2 кг, есть 4 кг — хватит примерно на месяц». */
export function recalcAfterSubstitution(estimate: ConsumptionEstimate, oldPack: PackSize, newPack: PackSize, qty = 1): number {
  if (dimension(oldPack) !== dimension(newPack)) {
    throw new Error(`Substitute measured in ${newPack.unit}, original in ${oldPack.unit}`);
  }
  if (!(estimate.unitsPerDay > 0)) throw new RangeError('unitsPerDay must be positive');
  return Math.max(1, Math.round((packUnits(newPack) * qty) / estimate.unitsPerDay));
}
