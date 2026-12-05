import { groupFills, unitsOf } from './consumption.js';
import type { ConsumptionEstimate, Kopecks, Product, Purchase } from './types.js';

const RUB = 100;

/** True once a buyer has restocked this product key in one shop on at least two separate occasions. */
export function shouldOfferMandate(purchases: Purchase[], productKey: string, products: Product[]): boolean {
  return [...groupFills(purchases, products).values()].some((g) => g.productKey === productKey && g.fills.length >= 2);
}

export interface MandateOffer {
  /** Goes to Mandate.productKey (one mandate per key). */
  productKey: string;
  items: { productId: string; qty: number }[];
  intervalDays: number;
  budgetPerOrder: Kopecks;
  budgetPerMonth: Kopecks;
  explanation: string;
}

/**
 * Mandate proposal from the last basket. Interval = units of the estimated product / units per day.
 * Budget per order = basket total rounded up; per month = per order × the most orders that fit
 * in a 31-day month, rounded up to 1 000 ₽.
 */
export function buildOffer(
  estimate: ConsumptionEstimate,
  items: { productId: string; qty: number }[],
  products: Product[],
): MandateOffer {
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines = items.map((item) => {
    const product = byId.get(item.productId);
    if (!product) throw new Error(`Unknown product ${item.productId}`);
    return { item, product };
  });
  const main = lines.filter((l) => l.product.normalizedKey === estimate.productKey);
  const units = main.reduce((s, l) => s + unitsOf(l.product, l.item.qty), 0);
  if (units <= 0 || !(estimate.unitsPerDay > 0)) throw new Error(`Basket has no '${estimate.productKey}' to schedule`);

  const intervalDays = Math.max(1, Math.round(units / estimate.unitsPerDay));
  const basketTotal = lines.reduce((s, l) => s + l.product.price * l.item.qty, 0);
  const budgetPerOrder = ceilTo(basketTotal, orderStep(basketTotal));
  const budgetPerMonth = ceilTo(budgetPerOrder * Math.ceil(31 / intervalDays), 1000 * RUB);

  const explanation =
    `${main[0].product.title} уходит примерно за ${duration(intervalDays)}. ` +
    `Будем привозить заранее, пока ещё есть запас, и напомним за 3 дня. ` +
    `Бюджет: до ${formatRub(budgetPerOrder)} за заказ и ${formatRub(budgetPerMonth)} в месяц. ` +
    `Списываем только после вашего «Подтверждаю».`;

  return { productKey: estimate.productKey, items: items.map(({ productId, qty }) => ({ productId, qty })), intervalDays, budgetPerOrder, budgetPerMonth, explanation };
}

function orderStep(total: Kopecks): Kopecks {
  if (total <= 1000 * RUB) return 100 * RUB;
  if (total <= 10_000 * RUB) return 500 * RUB;
  return 1000 * RUB;
}

const ceilTo = (value: number, step: number): number => Math.max(step, Math.ceil(value / step) * step);

/** "3 000 ₽", "2 840,50 ₽". */
export function formatRub(kopecks: Kopecks): string {
  const rub = Math.floor(Math.abs(kopecks) / RUB);
  const kop = Math.abs(kopecks) % RUB;
  const int = String(rub).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${kopecks < 0 ? '−' : ''}${int}${kop ? ',' + String(kop).padStart(2, '0') : ''} ₽`;
}

/** Russian plural: plural(5, ['день', 'дня', 'дней']) → 'дней'. */
export function plural(n: number, forms: [string, string, string]): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return forms[0];
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return forms[1];
  return forms[2];
}

/** Accusative duration after «за»: «5 дней», «неделю», «3 недели», «месяц». */
export function duration(days: number): string {
  if (days >= 28 && days <= 35) return 'месяц';
  if (days > 35) {
    const months = Math.round(days / 30);
    return `${months} ${plural(months, ['месяц', 'месяца', 'месяцев'])}`;
  }
  const weeks = Math.round(days / 7);
  if (days >= 7 && Math.abs(days - weeks * 7) <= 1) return weeks === 1 ? 'неделю' : `${weeks} ${plural(weeks, ['неделю', 'недели', 'недель'])}`;
  return `${days} ${plural(days, ['день', 'дня', 'дней'])}`;
}
