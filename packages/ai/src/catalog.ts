// Messy price list (CSV/XLSX rows) → clean products. Prices are parsed by code only.
import { extractPackSize, formatPack, lower, type PackSize } from './text.js';

export interface CleanProduct {
  sku: string;
  title: string;
  /** Kopecks. */
  price: number;
  category: string;
  packSize: PackSize | null;
  description: string;
  /** YooKassa receipt payment_subject. */
  paymentSubject: string;
  /** YooKassa receipt vat_code (1 — без НДС … 11 — 22%). */
  vatCode: number;
}

export interface CleanCatalog {
  products: CleanProduct[];
  warnings: string[];
}

type Field = 'sku' | 'title' | 'price' | 'category' | 'description' | 'pack' | 'vat' | 'subject' | 'unit';
const HEADERS: [Field, RegExp][] = [
  ['subject', /предмет\s*расч|признак/],
  ['price', /цена|стоим|price|руб|₽|розниц/],
  ['vat', /ндс|vat|налог/],
  ['sku', /^(арт|код|sku|id|ид)(?![а-яa-z])|артикул|код\s*товара|vendor\s*code|article/],
  ['category', /категор|группа|раздел|category|рубрик|^тип$/],
  ['description', /описан|description|комментар|примечан/],
  ['pack', /фасовк|вес|объ[её]м|упаковк|weight|volume|size/],
  ['unit', /^ед|единиц|unit/],
  ['title', /наимен|назван|товар|номенклат|name|title|product|позиция|продукт/],
];

const fieldOf = (header: string): Field | undefined => {
  const h = lower(header).replace(/[_*"'.:]+/g, ' ').trim();
  return HEADERS.find(([, re]) => re.test(h))?.[0];
};

/** «1 290,50 ₽» → 129050. Exact: no float multiplication. */
export function parsePrice(raw: string | undefined): number | null {
  if (!raw) return null;
  const s = String(raw).replace(/[\s  ]/g, '').replace(/руб\.?|р\.|₽|rub/gi, '');
  const m = s.match(/^(\d+)(?:[.,](\d{1,2}))?$/);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
}

export function parseVat(raw: string | undefined, dflt: number): number {
  if (!raw) return dflt;
  const v = lower(raw).replace(/\s/g, '');
  if (/без|нет|^-$|no/.test(v)) return 1;
  if (/^\d{1,2}$/.test(v) && !/%/.test(raw) && Number(v) <= 12 && !['0', '5', '7', '10'].includes(v)) return Number(v);
  const rate = v.match(/(\d+)(?:\/(\d+))?/);
  if (!rate) return dflt;
  const map: Record<string, number> = { '0': 2, '10': 3, '20': 4, '10/110': 5, '20/120': 6, '5': 7, '7': 8, '5/105': 9, '7/107': 10, '22': 11, '22/122': 12 };
  return map[rate[2] ? `${rate[1]}/${rate[2]}` : rate[1]] ?? dflt;
}

const CATEGORY_GUESS: [RegExp, string][] = [
  [/наполнит|litter/, 'Наполнители'],
  [/лакомств|снек|treat/, 'Лакомства'],
  [/корм|паучи|консерв|food|royal|canin|pro plan|purina|hill|acana|whiskas|felix|sheba/, 'Корма'],
  [/вода|water|бутыл/, 'Вода'],
  [/кофе|coffee|зерн|арабик|робуст/, 'Кофе'],
  [/чай|tea/, 'Чай'],
  [/витамин|бад|омега|капсул|таблет|магни|коллаген/, 'БАДы и витамины'],
  [/игрушк|когтеточ|лоток|миск|переноск/, 'Аксессуары'],
];
export const guessCategory = (title: string) => CATEGORY_GUESS.find(([re]) => re.test(lower(title)))?.[1] ?? 'Прочее';

/** XLSX exported with A/B/C or __EMPTY keys: the real header row is the first data row. */
function rekey(rows: Record<string, string>[]): Record<string, string>[] {
  const keysKnown = (r: Record<string, string>) => Object.keys(r).some((k) => fieldOf(k) === 'title');
  if (!rows.length || keysKnown(rows[0])) return rows;
  const idx = rows.slice(0, 10).findIndex((r) => Object.values(r).some((v) => fieldOf(String(v ?? '')) === 'title'));
  if (idx < 0) return rows;
  const header = rows[idx];
  return rows.slice(idx + 1).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [String(header[k] ?? k), v])));
}

export function cleanCatalogFallback(rawRows: Record<string, string>[], opts: { defaultVatCode?: number } = {}): CleanCatalog {
  const warnings: string[] = [];
  const products: CleanProduct[] = [];
  const seen = new Set<string>();
  let section = '';
  rekey(rawRows).forEach((raw, i) => {
    const row: Partial<Record<Field, string>> = {};
    for (const [k, v] of Object.entries(raw)) {
      const f = fieldOf(k);
      const val = String(v ?? '').trim();
      if (f && val && !row[f]) row[f] = val;
    }
    const line = i + 1;
    const title = row.title?.replace(/\s+/g, ' ');
    const price = parsePrice(row.price);
    if (!title) {
      if (Object.values(raw).some((v) => String(v ?? '').trim())) warnings.push(`Строка ${line}: нет названия — пропущена`);
      return;
    }
    if (price === null) {
      // A row with a name but no price is a section header in typical Russian price lists.
      if (!row.price && Object.values(row).filter(Boolean).length === 1) section = title;
      else warnings.push(`Строка ${line} «${title}»: не разобрана цена «${row.price ?? ''}» — пропущена`);
      return;
    }
    if (price === 0) warnings.push(`Строка ${line} «${title}»: цена 0`);
    let sku = row.sku ?? '';
    if (!sku) {
      sku = `AUTO-${line}`;
      warnings.push(`Строка ${line} «${title}»: нет артикула, присвоен ${sku}`);
    }
    if (seen.has(sku)) {
      warnings.push(`Строка ${line}: артикул ${sku} повторяется — пропущена`);
      return;
    }
    seen.add(sku);
    const packSize = extractPackSize(title) ?? extractPackSize(`${row.pack ?? ''} ${row.unit ?? ''}`);
    products.push({
      sku,
      title,
      price,
      category: row.category ?? (section || guessCategory(title)),
      packSize,
      description: row.description ?? [title, packSize && `Фасовка: ${formatPack(packSize)}`].filter(Boolean).join('. ') + '.',
      paymentSubject: /услуг|service/.test(lower(row.subject ?? '')) ? 'service' : 'commodity',
      vatCode: parseVat(row.vat, opts.defaultVatCode ?? 1),
    });
  });
  if (!products.length) warnings.push('Не найдено ни одного товара: проверьте, что есть колонки «Наименование» и «Цена»');
  return { products, warnings };
}
