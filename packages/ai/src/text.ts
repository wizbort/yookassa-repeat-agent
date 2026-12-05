// Deterministic text helpers shared by the fallbacks.

export interface PackSize {
  value: number;
  unit: 'kg' | 'g' | 'l' | 'pcs';
}

export const lower = (s: string) => s.toLowerCase().replace(/ё/g, 'е');

const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh',
  щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

export const translit = (s: string) => [...lower(s)].map((c) => TRANSLIT[c] ?? c).join('');

const UNIT: [RegExp, PackSize['unit'], number][] = [
  [/^(кг|kg|килограмм\S*)$/, 'kg', 1],
  [/^(г|гр|g|gr|грамм\S*)$/, 'g', 1],
  [/^(л|l|литр\S*|ltr)$/, 'l', 1],
  [/^(мл|ml)$/, 'l', 0.001],
  [/^(шт|штук\S*|pcs|таб|табл\S*|tab\S*|капс\S*|caps\S*|пак\S*|саше)$/, 'pcs', 1],
];

const PACK_RE = /(\d+(?:[.,]\d+)?)\s*(кг|kg|килограмм\S*|гр|г|gr|g|мл|ml|литр\S*|ltr|л|l|шт|штук\S*|pcs|табл\S*|таб|tab\S*|капс\S*|caps\S*|пак\S*|саше)(?![a-zа-я])/gi;

/** Pack size from a title: «2кг», «19 л», «60 таб», «500 мл» → {0.5, l}. Weight/volume beats piece count. */
export function extractPackSize(title: string): PackSize | null {
  let pcs: PackSize | null = null;
  for (const m of lower(title).matchAll(PACK_RE)) {
    const value = Number(m[1].replace(',', '.'));
    const u = UNIT.find(([re]) => re.test(m[2]));
    if (!u || !(value > 0)) continue;
    const pack = { value: +(value * u[2]).toFixed(3), unit: u[1] };
    if (pack.unit !== 'pcs') return pack;
    pcs ??= pack;
  }
  return pcs;
}

export const stripPackSize = (title: string) => lower(title).replace(PACK_RE, ' ');

/** Pack size in base units (kg, l, pcs) so «400 г» equals «0.4 кг». */
export function packBase(p: PackSize | null): { dim: string; v: number } | null {
  if (!p) return null;
  return p.unit === 'g' ? { dim: 'kg', v: p.value / 1000 } : { dim: p.unit, v: p.value };
}

export function samePack(a: PackSize | null, b: PackSize | null): boolean {
  const x = packBase(a);
  const y = packBase(b);
  if (!x || !y) return x === y;
  return x.dim === y.dim && Math.abs(x.v - y.v) < 1e-6;
}

export const formatPack = (p: PackSize | null) =>
  p ? `${String(p.value).replace('.', ',')} ${{ kg: 'кг', g: 'г', l: 'л', pcs: 'шт' }[p.unit]}` : '';

const BRAND_ALIASES: Record<string, string> = {
  rc: 'royal canin', pp: 'pro plan', proplan: 'pro plan', hills: 'hill s',
};

const STOP = new Set([
  'для', 'и', 'с', 'со', 'в', 'на', 'по', 'от', 'из', 'the', 'for', 'and', 'with', 'of',
  'корм', 'корма', 'наполнитель', 'наполнителя', 'вода', 'кофе', 'напиток', 'товар',
  'упаковка', 'уп', 'пакет', 'мешок', 'шт', 'pack', 'food', 'питьевая', 'питьевой', 'паучи', 'пауч', 'чай',
  'витамины', 'бад',
]);

/** Phonetic skeleton of a latin token: first letter + consonants, so «kanin»≈«canin», «urinari»≈«urinary». */
function skeleton(t: string): string {
  if (/^\d/.test(t)) return t;
  const s = t.replace(/wh/g, 'v').replace(/ph/g, 'f').replace(/qu/g, 'kv').replace(/w/g, 'v').replace(/x/g, 'ks')
    .replace(/dzh/g, 'g').replace(/zh/g, 'j').replace(/sch/g, 'sh').replace(/tch/g, 'ch').replace(/ts/g, 'z')
    .replace(/c/g, 'k').replace(/q/g, 'k');
  const rest = s.slice(1).replace(/[aeiouy]/g, '');
  return (s[0].replace(/[aeiouy]/, 'a') + rest).replace(/(.)\1+/g, '$1');
}

/** Normalized tokens of a title without pack size, stop words and one-letter noise. */
export function titleTokens(title: string): string[] {
  const words = stripPackSize(title).replace(/['’`]/g, '').split(/[^a-zа-я0-9]+/i).filter((w) => w && !STOP.has(w));
  const latin = words.map(translit).flatMap((w) => (BRAND_ALIASES[w] ?? w).split(' '));
  return [...new Set(latin.filter((w) => w.length > 1).map(skeleton))];
}

/** Tokens overlap enough: ≥80% of the longer title, or the shorter one (≥3 tokens) is fully inside. */
export function similarTitles(a: string[], b: string[]): boolean {
  if (!a.length || !b.length) return false;
  const B = new Set(b);
  const common = a.filter((t) => B.has(t)).length;
  const min = Math.min(a.length, b.length);
  return common / Math.max(a.length, b.length) >= 0.8 || (common === min && min >= 3);
}

/** Product key without pack size: «RC Urinary 2кг» and «Royal Canin Urinary 4 kg» share it (ARCHITECTURE: keys). */
export const productKey = (...titles: string[]) => {
  const sets = titles.map(titleTokens);
  const common = sets[0].filter((t) => sets.every((s) => s.includes(t)));
  return [...(common.length ? common : sets[0])].sort().join('-');
};

/** Crude Russian stem: «наполнителя»→«напол», «корма»→«корм», «воду»→«вод». */
export function stem(w: string): string {
  const s = lower(w).replace(/[^a-zа-я0-9]/g, '');
  return s.length > 5 ? s.slice(0, 5) : s.replace(/(ами|ями|ой|ей|ом|ем|а|я|ы|и|у|ю|е|о)$/, '');
}

export function rubles(kopecks: number): string {
  const r = Math.floor(kopecks / 100);
  const k = kopecks % 100;
  const int = String(r).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${int}${k ? ',' + String(k).padStart(2, '0') : ''} ₽`;
}

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
