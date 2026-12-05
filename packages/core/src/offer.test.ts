import { describe, expect, it } from 'vitest';
import { buildOffer, duration, formatRub, plural, shouldOfferMandate } from './offer.js';
import { day, estimate, food, litter, litter10, products, purchase, toy } from './fixtures.js';

describe('shouldOfferMandate', () => {
  it('not after the first purchase', () => {
    expect(shouldOfferMandate([purchase(day(0), [[litter, 1]])], 'litter', products)).toBe(false);
  });
  it('after the second purchase of the same key, even under another pack size', () => {
    const list = [purchase(day(0), [[litter, 1]]), purchase(day(21), [[litter10, 1]])];
    expect(shouldOfferMandate(list, 'litter', products)).toBe(true);
    expect(shouldOfferMandate(list, 'food', products)).toBe(false);
  });
  it('two purchases on the same day are one restock', () => {
    const list = [purchase(day(0), [[litter, 1]]), purchase(new Date(day(0).getTime() + 600_000), [[litter, 1]])];
    expect(shouldOfferMandate(list, 'litter', products)).toBe(false);
  });
  it('purchases of different buyers do not add up', () => {
    const list = [purchase(day(0), [[litter, 1]]), purchase(day(21), [[litter, 1]], { buyerId: 'other' })];
    expect(shouldOfferMandate(list, 'litter', products)).toBe(false);
  });
});

describe('buildOffer', () => {
  it('2 840 ₽ basket of litter lasting 3 weeks → 3 000 ₽ per order, 6 000 ₽ per month', () => {
    const offer = buildOffer(estimate(10 / 21), [{ productId: litter.id, qty: 2 }], products);
    expect(offer.intervalDays).toBe(21);
    expect(offer.budgetPerOrder).toBe(300_000);
    expect(offer.budgetPerMonth).toBe(600_000); // up to 2 deliveries fit in a 31-day month
    expect(offer.items).toEqual([{ productId: litter.id, qty: 2 }]);
    expect(offer.productKey).toBe('litter');
    expect(offer.explanation).toContain('Наполнитель комкующийся 5 кг уходит примерно за 3 недели');
    expect(offer.explanation).toContain('до 3 000 ₽ за заказ и 6 000 ₽ в месяц');
    expect(offer.explanation).toContain('«Подтверждаю»');
  });

  it('a basket total already on a round number is not raised', () => {
    const offer = buildOffer(estimate(0.25), [{ productId: litter10.id, qty: 1 }, { productId: toy.id, qty: 2 }], products);
    expect(offer.budgetPerOrder).toBe(300_000); // 2 600 + 400 = 3 000 ₽
    expect(offer.intervalDays).toBe(40);
    expect(offer.budgetPerMonth).toBe(300_000); // one delivery per month
  });

  it('weekly small basket: 100 ₽ steps, monthly covers 5 deliveries', () => {
    const offer = buildOffer(estimate(0.4 / 7, 'food'), [{ productId: food.id, qty: 1 }], products);
    expect(offer.intervalDays).toBe(7);
    expect(offer.budgetPerOrder).toBe(50_000);
    expect(offer.budgetPerMonth).toBe(300_000); // 5 × 500 = 2 500 → 3 000 ₽
    expect(offer.explanation).toContain('за неделю');
  });

  it('throws when the basket has none of the estimated product', () => {
    expect(() => buildOffer(estimate(0.25), [{ productId: food.id, qty: 1 }], products)).toThrow();
    expect(() => buildOffer(estimate(0.25), [{ productId: 'nope', qty: 1 }], products)).toThrow(/Unknown product/);
  });
});

describe('Russian formatting', () => {
  it('formatRub', () => {
    expect(formatRub(284_000)).toBe('2 840 ₽');
    expect(formatRub(1_000_000)).toBe('10 000 ₽');
    expect(formatRub(99_950)).toBe('999,50 ₽');
    expect(formatRub(5)).toBe('0,05 ₽');
  });
  it('plural', () => {
    const f: [string, string, string] = ['день', 'дня', 'дней'];
    expect([1, 2, 5, 11, 12, 21, 22, 25, 111].map((n) => plural(n, f))).toEqual(['день', 'дня', 'дней', 'дней', 'дней', 'день', 'дня', 'дней', 'дней']);
  });
  it('duration', () => {
    expect(duration(5)).toBe('5 дней');
    expect(duration(7)).toBe('неделю');
    expect(duration(10)).toBe('10 дней');
    expect(duration(14)).toBe('2 недели');
    expect(duration(21)).toBe('3 недели');
    expect(duration(30)).toBe('месяц');
    expect(duration(60)).toBe('2 месяца');
  });
});
