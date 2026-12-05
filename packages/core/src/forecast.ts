import { addDays, packUnits } from './consumption.js';
import type { ConsumptionEstimate, IsoDate, Kopecks, LineItem, Mandate, Product } from './types.js';

export interface ForecastOrder {
  date: IsoDate;
  mandateId: string;
  shopId: string;
  buyerId: string;
  items: LineItem[];
  total: Kopecks;
}

export interface ForecastProduct {
  productId: string;
  title: string;
  qty: number;
  /** Physical amount for purchasing: «нужно 600 кг наполнителя». */
  units: number;
  unit: 'kg' | 'l' | 'pcs';
  revenue: Kopecks;
}

export interface DemandForecast {
  orders: ForecastOrder[];
  revenue: Kopecks;
  byProduct: ForecastProduct[];
}

/**
 * Expected mandate orders in [now, now + days] at current prices, for the merchant dashboard.
 * Active mandates only; repeats every mandate.intervalDays. Overdue orders are counted at `now`.
 * `estimates` is unused since intervalDays became required; kept so callers' signature stays stable.
 */
export function forecastDemand(
  mandates: Mandate[],
  _estimates: ConsumptionEstimate[],
  products: Product[],
  now: Date,
  days = 30,
): DemandForecast {
  const byId = new Map(products.map((p) => [p.id, p]));
  const end = addDays(now, days);
  const orders: ForecastOrder[] = [];

  for (const mandate of mandates) {
    if (mandate.status !== 'active') continue;
    const items: LineItem[] = mandate.items.flatMap((i) => {
      const product = byId.get(i.productId);
      return product ? [{ productId: i.productId, qty: i.qty, price: product.price }] : [];
    });
    if (items.length === 0) continue;
    const total = items.reduce((s, i) => s + i.price * i.qty, 0);
    const interval = mandate.intervalDays;
    let date = mandate.nextOrderAt ? new Date(mandate.nextOrderAt) : addDays(now, interval);
    if (date < now) date = now;
    while (date <= end) {
      orders.push({ date: date.toISOString(), mandateId: mandate.id, shopId: mandate.shopId, buyerId: mandate.buyerId, items, total });
      if (!(interval > 0)) break;
      date = addDays(date, interval);
    }
  }
  orders.sort((a, b) => a.date.localeCompare(b.date));

  const agg = new Map<string, ForecastProduct>();
  for (const order of orders) {
    for (const item of order.items) {
      const product = byId.get(item.productId)!;
      const row = agg.get(item.productId) ?? {
        productId: item.productId,
        title: product.title,
        qty: 0,
        units: 0,
        unit: !product.packSize ? 'pcs' : product.packSize.unit === 'g' ? 'kg' : product.packSize.unit,
        revenue: 0,
      };
      row.qty += item.qty;
      row.units += packUnits(product.packSize) * item.qty;
      row.revenue += item.price * item.qty;
      agg.set(item.productId, row);
    }
  }

  return {
    orders,
    revenue: orders.reduce((s, o) => s + o.total, 0),
    byProduct: [...agg.values()].sort((a, b) => b.revenue - a.revenue),
  };
}
