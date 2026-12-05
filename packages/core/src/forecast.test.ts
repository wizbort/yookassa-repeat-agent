import { describe, expect, it } from 'vitest';
import { forecastDemand } from './forecast.js';
import { day, food, litter, mandate, products, T0 } from './fixtures.js';

describe('forecastDemand', () => {
  it('repeats each active mandate every interval within the horizon', () => {
    const m = mandate({ nextOrderAt: day(5).toISOString(), intervalDays: 10 });
    const f = forecastDemand([m], [], products, T0, 30);
    expect(f.orders.map((o) => o.date)).toEqual([day(5), day(15), day(25)].map((d) => d.toISOString()));
    expect(f.orders[0]).toMatchObject({ mandateId: 'm1', shopId: 'shop', buyerId: 'buyer', total: 284_000 });
    expect(f.revenue).toBe(3 * 284_000);
    expect(f.byProduct).toEqual([{ productId: litter.id, title: litter.title, qty: 6, units: 30, unit: 'kg', revenue: 3 * 284_000 }]);
  });

  it('skips inactive mandates, sorts orders, aggregates products by revenue', () => {
    const a = mandate({ id: 'a', nextOrderAt: day(20).toISOString(), intervalDays: 30 });
    const b = mandate({ id: 'b', buyerId: 'b2', items: [{ productId: food.id, qty: 2 }], nextOrderAt: day(3).toISOString(), intervalDays: 30 });
    const paused = mandate({ id: 'p', status: 'paused' });
    const f = forecastDemand([a, b, paused], [], products, T0);
    expect(f.orders.map((o) => o.mandateId)).toEqual(['b', 'a']);
    expect(f.byProduct.map((p) => p.productId)).toEqual([litter.id, food.id]);
    expect(f.byProduct[1]).toMatchObject({ qty: 2, units: 0.8, unit: 'kg', revenue: 90_000 });
    expect(f.revenue).toBe(284_000 + 90_000);
  });

  it('overdue orders count now; no next date → one interval from now', () => {
    const overdue = forecastDemand([mandate({ nextOrderAt: day(-3).toISOString(), intervalDays: 20 })], [], products, T0, 30);
    expect(overdue.orders.map((o) => o.date)).toEqual([T0, day(20)].map((d) => d.toISOString()));
    const unset = forecastDemand([mandate({ nextOrderAt: null, intervalDays: 20 })], [], products, T0, 30);
    expect(unset.orders.map((o) => o.date)).toEqual([day(20).toISOString()]);
  });

  it('uses current prices', () => {
    const pricier = products.map((p) => (p.id === litter.id ? { ...p, price: 150_000 } : p));
    const f = forecastDemand([mandate({ nextOrderAt: day(1).toISOString() })], [], pricier, T0, 10);
    expect(f.orders[0].total).toBe(300_000);
  });

  it('empty input → empty forecast', () => {
    expect(forecastDemand([], [], products, T0)).toEqual({ orders: [], revenue: 0, byProduct: [] });
  });
});
