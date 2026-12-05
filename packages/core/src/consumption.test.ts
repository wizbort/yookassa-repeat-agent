import { describe, expect, it } from 'vitest';
import { estimateConsumption, planNextOrder, predictRunOut, recalcAfterSubstitution, unitsOf } from './consumption.js';
import { day, estimate, food, litter, litter10, mandate, products, purchase, toy, T0 } from './fixtures.js';

const rateOf = (purchases: ReturnType<typeof purchase>[], key = 'litter', opts = {}) =>
  estimateConsumption(purchases, products, day(365), opts).find((e) => e.productKey === key);

describe('unitsOf', () => {
  it('converts grams to kg and counts packs without size as pieces', () => {
    expect(unitsOf(litter, 2)).toBe(10);
    expect(unitsOf(food, 3)).toBeCloseTo(1.2);
    expect(unitsOf(toy, 4)).toBe(4);
  });
});

describe('estimateConsumption', () => {
  it('needs at least two purchases', () => {
    expect(estimateConsumption([purchase(day(0), [[litter, 1]])], products, day(30))).toEqual([]);
  });

  it('one purchase is enough with a shop-provided typical rate', () => {
    const [e] = estimateConsumption([purchase(day(0), [[litter, 1]])], products, day(30), { typicalUnitsPerDay: { litter: 0.25 } });
    expect(e.unitsPerDay).toBe(0.25);
    expect(e.confidence).toBe(0.3);
    expect(e.basedOn).toBe(1);
  });

  it('regular buyer: 5 kg every 20 days → 0.25 kg/day', () => {
    const e = rateOf([purchase(day(0), [[litter, 1]]), purchase(day(20), [[litter, 1]]), purchase(day(40), [[litter, 1]])])!;
    expect(e.unitsPerDay).toBeCloseTo(0.25);
    expect(e.basedOn).toBe(3);
    expect(e.confidence).toBeCloseTo(0.67, 2);
  });

  it('quantity-weighted: 2 packs at once last twice as long, the rate stays the same', () => {
    const e = rateOf([purchase(day(0), [[litter, 2]]), purchase(day(40), [[litter, 1]]), purchase(day(60), [[litter, 1]])])!;
    expect(e.unitsPerDay).toBeCloseTo(0.25);
  });

  it('different pack sizes of one product key are compared in kg', () => {
    const e = rateOf([purchase(day(0), [[litter10, 1]]), purchase(day(40), [[litter, 1]]), purchase(day(60), [[litter, 1]])])!;
    expect(e.unitsPerDay).toBeCloseTo(0.25);
  });

  it('stockpiling: an early top-up is merged, not read as a burst of consumption', () => {
    // 5 kg, then 5 more after 3 days (sale), then next purchase after 40 days total.
    const e = rateOf([purchase(day(0), [[litter, 1]]), purchase(day(3), [[litter, 1]]), purchase(day(40), [[litter, 1]])])!;
    expect(e.unitsPerDay).toBeCloseTo(10 / 40);
  });

  it('irregular gaps are smoothed (newest weighs most)', () => {
    // Gaps 20, 25, 15 days for 5 kg each: rates 0.25, 0.2, 0.333.
    const e = rateOf([
      purchase(day(0), [[litter, 1]]),
      purchase(day(20), [[litter, 1]]),
      purchase(day(45), [[litter, 1]]),
      purchase(day(60), [[litter, 1]]),
    ])!;
    const expected = 0.5 * (5 / 15) + 0.5 * (0.5 * 0.2 + 0.5 * 0.25);
    expect(e.unitsPerDay).toBeCloseTo(expected);
    expect(e.confidence).toBeLessThan(0.75);
    expect(e.confidence).toBeGreaterThan(0.3);
  });

  it('same-day purchases count as one restock', () => {
    const e = rateOf([purchase(day(0), [[litter, 1]]), purchase(new Date(day(0).getTime() + 3_600_000), [[litter, 1]]), purchase(day(40), [[litter, 1]])])!;
    expect(e.unitsPerDay).toBeCloseTo(0.25);
    expect(e.basedOn).toBe(3);
  });

  it('history is per shop: the same buyer and key in two shops are separate estimates', () => {
    const list = [
      purchase(day(0), [[litter, 1]]),
      purchase(day(20), [[litter, 1]]),
      purchase(day(5), [[litter, 1]], { shopId: 'shop2' }),
      purchase(day(15), [[litter, 1]], { shopId: 'shop2' }),
    ];
    const all = estimateConsumption(list, products, day(30));
    expect(all.find((e) => e.shopId === 'shop')!.unitsPerDay).toBeCloseTo(0.25);
    expect(all.find((e) => e.shopId === 'shop2')!.unitsPerDay).toBeCloseTo(0.5);
  });

  it('separates buyers and product keys, ignores purchases after now', () => {
    const list = [
      purchase(day(0), [[litter, 1], [food, 1]]),
      purchase(day(20), [[litter, 1], [food, 1]]),
      purchase(day(0), [[litter, 1]], { buyerId: 'other' }),
      purchase(day(10), [[litter, 1]], { buyerId: 'other' }),
      purchase(day(30), [[litter, 5]]),
    ];
    const all = estimateConsumption(list, products, day(25));
    expect(all.map((e) => `${e.buyerId}/${e.productKey}`).sort()).toEqual(['buyer/food', 'buyer/litter', 'other/litter']);
    expect(all.find((e) => e.buyerId === 'buyer' && e.productKey === 'litter')!.unitsPerDay).toBeCloseTo(0.25);
    expect(all.find((e) => e.buyerId === 'other')!.unitsPerDay).toBeCloseTo(0.5);
    expect(all.find((e) => e.productKey === 'food')!.unitsPerDay).toBeCloseTo(0.02);
  });

  it('typical rate seeds the smoothing', () => {
    const e = rateOf([purchase(day(0), [[litter, 1]]), purchase(day(10), [[litter, 1]])], 'litter', { typicalUnitsPerDay: { litter: 0.25 } })!;
    expect(e.unitsPerDay).toBeCloseTo(0.5 * 0.5 + 0.5 * 0.25);
  });
});

describe('predictRunOut', () => {
  it('last purchase + units / rate', () => {
    expect(predictRunOut(estimate(0.25), T0, 10)).toEqual(day(40));
  });
  it('rejects a non-positive rate', () => {
    expect(() => predictRunOut(estimate(0), T0, 10)).toThrow(RangeError);
  });
});

describe('planNextOrder', () => {
  it('delivers safetyDays before run-out, reminds 3 days earlier', () => {
    const plan = planNextOrder(mandate(), [estimate(0.25)], day(1), {
      products,
      purchases: [purchase(day(0), [[litter, 2]])],
      safetyDays: 2,
    });
    expect(plan.scheduledFor).toEqual(day(38));
    expect(plan).toEqual({ scheduledFor: day(38), reminderAt: day(35) });
  });

  it('without history assumes the mandate basket arrives now', () => {
    const plan = planNextOrder(mandate(), [estimate(0.25)], T0, { products });
    expect(plan.scheduledFor).toEqual(day(38));
  });

  it('uses only the mandate key: other items and other shops do not move the date', () => {
    const m = mandate({ items: [{ productId: litter.id, qty: 2 }, { productId: toy.id, qty: 1 }] });
    const otherShop = { ...estimate(5), shopId: 'shop2' };
    const plan = planNextOrder(m, [otherShop, estimate(0.25), estimate(5, 'toy')], T0, {
      products,
      purchases: [purchase(day(-5), [[litter, 1]], { shopId: 'shop2' })],
    });
    expect(plan.scheduledFor).toEqual(day(38));
  });

  it('overdue: not sooner than tomorrow, reminder right away', () => {
    const plan = planNextOrder(mandate(), [estimate(0.25)], day(50), { products, purchases: [purchase(day(0), [[litter, 2]])] });
    expect(plan.scheduledFor).toEqual(day(51));
    expect(plan.reminderAt).toEqual(day(50));
  });

  it('throws without an estimate for the mandate key', () => {
    expect(() => planNextOrder(mandate(), [estimate(0.1, 'food')], T0, { products })).toThrow(/No consumption estimate/);
  });
});

describe('recalcAfterSubstitution', () => {
  it('2 kg → 4 kg doubles the interval', () => {
    const e = estimate(2 / 15);
    expect(recalcAfterSubstitution(e, { value: 2, unit: 'kg' }, { value: 4, unit: 'kg' })).toBe(30);
  });
  it('grams and kilograms are comparable', () => {
    expect(recalcAfterSubstitution(estimate(0.1), { value: 2, unit: 'kg' }, { value: 1500, unit: 'g' })).toBe(15);
  });
  it('rejects a substitute in another measure', () => {
    expect(() => recalcAfterSubstitution(estimate(0.1), { value: 2, unit: 'kg' }, { value: 2, unit: 'l' })).toThrow();
  });
});
