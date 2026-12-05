// Deterministic stand-in for packages/ai (no LLM): keyword rules and regexes.
import type { PackSize } from '@regulyar/core';
import type { AiPort, CatalogRow, ReplyIntent } from '../ports.ts';

const fb = <T>(result: T) => Promise.resolve({ result, source: 'fallback' as const });

export function parsePack(title: string): PackSize | null {
  // no \b: it does not work next to Cyrillic letters in JS regexes
  const m = title.toLowerCase().replace(/(\d),(\d)/g, '$1.$2').match(/(\d+(?:\.\d+)?)\s*(кг|kg|гр|г|g|л|l|шт|pcs)(?![a-zа-яё])/);
  if (!m) return null;
  const value = Number(m[1]);
  const u = m[2];
  const unit = u === 'кг' || u === 'kg' ? 'kg' : u === 'л' || u === 'l' ? 'l' : u === 'шт' || u === 'pcs' ? 'pcs' : 'g';
  return { value, unit };
}

export function keyOf(title: string) {
  return title
    .toLowerCase()
    .replace(/[«»"(),.]/g, ' ')
    .replace(/\d+(?:[.,]\d+)?\s*(кг|kg|гр|г|g|л|l|шт|pcs|мл)?(?![a-zа-яё])/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 3)
    .join('-');
}

const INTENTS: [RegExp, ReplyIntent][] = [
  [/отмен|отказ|больше не (надо|нужно)|стоп/, 'cancel_mandate'],
  [/возврат|верните|недовез|не привез/, 'refund'],
  [/пропуст|не надо|не нужно|в этот раз нет/, 'skip'],
  [/раньше|заканчива|законч|кончил|кончается|на исходе|срочно/, 'earlier'],
  [/перенес|позже|попозже|ещё есть|еще есть|много остал|рано/, 'postpone'],
  [/корзин|добав|убер|измен|поменя|другой корм/, 'edit_cart'],
  [/^(да|ок|ok|ага|давай|подтвер|везите|привозите|конечно)/, 'confirm'],
];

const price = (s: string | undefined) => {
  const n = Number(String(s ?? '').replace(/[^\d.,]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

const pick = (row: Record<string, string>, ...names: string[]) => {
  for (const [k, v] of Object.entries(row)) if (names.includes(k.trim().toLowerCase())) return v?.trim();
  return undefined;
};

export const stubAi: AiPort = {
  normalizeProducts(titles) {
    const groups = new Map<string, { key: string; titles: string[]; packSize: PackSize | null }>();
    for (const t of titles) {
      const key = keyOf(t);
      const g = groups.get(key) ?? { key, titles: [], packSize: parsePack(t) };
      g.titles.push(t);
      groups.set(key, g);
    }
    return fb([...groups.values()]);
  },
  classifyPurchase(history) {
    return fb(history.length >= 2 ? 'regular' : 'one_off');
  },
  parseReply(text) {
    const t = text.trim().toLowerCase();
    const hit = INTENTS.find(([re]) => re.test(t));
    return fb({ intent: hit ? hit[1] : 'other' });
  },
  explainOffer(i) {
    const days = Math.round(i.intervalDays);
    const rub = (k: number) => `${Math.round(k / 100).toLocaleString('ru-RU')} ₽`;
    return fb(
      `${i.title} у вас уходит примерно за ${days} дн. — посчитали по ${i.basedOn} покупкам с учётом количества. ` +
        `Создать поручение? Привезём, пока ещё есть запас; за 3 дня спросим «как запасы?». ` +
        `Бюджет: до ${rub(i.budgetPerOrder)} за раз, до ${rub(i.budgetPerMonth)} в месяц. Без вашего «да» ничего не списываем.`,
    );
  },
  cleanCatalog(rows) {
    const out: CatalogRow[] = [];
    rows.forEach((r, n) => {
      const title = pick(r, 'title', 'название', 'наименование', 'товар', 'name');
      if (!title) return;
      const stock = pick(r, 'stock', 'наличие', 'остаток', 'in_stock');
      out.push({
        sku: pick(r, 'sku', 'артикул', 'код', 'id') || `row-${n + 1}`,
        title,
        normalizedKey: keyOf(title),
        packSize: parsePack(title),
        price: price(pick(r, 'price', 'цена', 'стоимость')),
        category: pick(r, 'category', 'категория', 'группа') || 'Товары',
        description: pick(r, 'description', 'описание') || '',
        inStock: stock === undefined || stock === '' ? true : !/^(0|нет|no|false)$/i.test(stock),
      });
    });
    return fb(out);
  },
  suggestSubstitute(product, catalog) {
    const size = (p: PackSize | null) => (p ? (p.unit === 'g' ? p.value / 1000 : p.value) : 1);
    const alt = catalog
      .filter((c) => c.id !== product.id && c.inStock && c.normalizedKey === product.normalizedKey)
      .sort((a, b) => Math.abs(size(a.packSize) - size(product.packSize)) - Math.abs(size(b.packSize) - size(product.packSize)))[0];
    return fb(alt ? { productId: alt.id, reason: `тот же товар в другой фасовке` } : null);
  },
};
