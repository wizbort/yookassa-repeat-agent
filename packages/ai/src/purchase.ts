// Purchase classification and the offer text.
import { lower, plural, rubles } from './text.js';

export type PurchaseKind = 'regular' | 'one_off' | 'gift';
export interface PurchaseLine {
  title: string;
  qty: number;
  date: string;
}
export interface Classification {
  kind: PurchaseKind;
  reason: string;
}

const GIFT = /подар|сертификат|открытк|празднич|новогодн|ленточк|бант|gift|present|набор\s+(в\s+)?коробк/;

/** History of one product (or one receipt line) of one buyer. */
export function classifyPurchaseFallback(history: PurchaseLine[]): Classification {
  const gift = history.find((h) => GIFT.test(lower(h.title)));
  if (gift) return { kind: 'gift', reason: `В названии «${gift.title}» подарочные слова` };
  const dates = [...new Set(history.map((h) => h.date.slice(0, 10)))].sort();
  if (dates.length < 2) return { kind: 'one_off', reason: 'Куплено один раз — пока не повтор' };
  const gaps = dates.slice(1).map((d, i) => (Date.parse(d) - Date.parse(dates[i])) / 86_400_000);
  const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  if (avg > 180) return { kind: 'one_off', reason: `Покупки реже раза в полгода (в среднем ${Math.round(avg)} дн.)` };
  const qtys = history.map((h) => h.qty).sort((a, b) => a - b);
  const median = qtys[Math.floor(qtys.length / 2)];
  const spike = history.find((h) => h.qty >= 4 * median && h.qty >= 4);
  if (spike && dates.length === 2)
    return { kind: 'one_off', reason: `Одна покупка аномально большая (${spike.qty} шт при обычных ${median})` };
  return { kind: 'regular', reason: `${dates.length} ${plural(dates.length, 'покупка', 'покупки', 'покупок')}, в среднем раз в ${Math.round(avg)} дн.` };
}

export interface OfferInput {
  productTitle: string;
  intervalDays: number;
  /** Kopecks. */
  budgetPerOrder: number;
  /** Kopecks. */
  budgetPerMonth: number;
  /** Number of purchases the interval is based on. */
  basedOn: number;
}

export function intervalText(days: number): string {
  const d = Math.max(1, Math.round(days));
  if (d === 1) return 'каждый день';
  if (d % 7 === 0 && d <= 56) return d === 7 ? 'раз в неделю' : `раз в ${d / 7} ${plural(d / 7, 'неделю', 'недели', 'недель')}`;
  if (d >= 28 && d <= 31) return 'раз в месяц';
  return `раз в ${d} ${plural(d, 'день', 'дня', 'дней')}`;
}

export function explainOfferFallback(o: OfferInput): string {
  const n = o.basedOn;
  return (
    `«${o.productTitle}» вы берёте примерно ${intervalText(o.intervalDays)} — так выходит по ${n} ${plural(n, 'покупке', 'покупкам', 'покупкам')}. ` +
    `Могу привозить сам: за 3 дня спрошу, нужно ли, и ничего не спишу без вашего «да». ` +
    `Бюджет: до ${rubles(o.budgetPerOrder)} за раз и до ${rubles(o.budgetPerMonth)} в месяц. Создать поручение?`
  );
}

const HEALTH = /здоров|болезн|болеет|болит|лечен|диагноз|симптом|врач|ветеринар|аллерг|диабет|беремен|похуд|почк|мочек|цистит|лишн\S*\s+вес|самочувств/;

/** An LLM offer text is accepted only if it keeps the code's numbers, asks the question and stays off health. */
export function offerTextIsSafe(text: string, o: OfferInput): boolean {
  const body = lower(text).replace(lower(o.productTitle), '').replace(/\s/g, ' ');
  const norm = (s: string) => s.replace(/\s/g, '');
  const amounts = [...text.matchAll(/(\d[\d\s  ]*(?:[.,]\d+)?)\s*(?:₽|руб)/g)].map((m) => norm(m[1]).replace(/[.,]00$/, ''));
  const allowed = [o.budgetPerOrder, o.budgetPerMonth].map((k) => norm(rubles(k)).replace('₽', ''));
  return (
    /создать поручение\?/i.test(text) &&
    !HEALTH.test(body) &&
    allowed.every((a) => amounts.includes(a)) &&
    amounts.every((a) => allowed.includes(a)) &&
    text.length <= 600
  );
}
