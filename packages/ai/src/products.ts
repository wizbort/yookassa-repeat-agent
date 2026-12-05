// Product grouping (same product under different names) and substitutes.
import { extractPackSize, formatPack, packBase, productKey, samePack, similarTitles, titleTokens, type PackSize } from './text.js';

export interface ProductGroup {
  key: string;
  canonicalTitle: string;
  members: string[];
  packSize: PackSize | null;
}

/** Key computed by code from the canonical title, so it is stable whichever path grouped the titles. */
export const groupOf = (members: string[], canonicalTitle?: string): ProductGroup => {
  const canonical = canonicalTitle ?? [...members].sort((a, b) => b.length - a.length)[0];
  const packSize = extractPackSize(canonical) ?? members.map(extractPackSize).find(Boolean) ?? null;
  return { key: productKey(canonical, packSize), canonicalTitle: canonical, members, packSize };
};

export function normalizeProductsFallback(titles: string[]): { groups: ProductGroup[] } {
  const uniq = [...new Set(titles.map((t) => t.trim()).filter(Boolean))];
  const info = uniq.map((t) => ({ t, tokens: titleTokens(t), pack: extractPackSize(t) }));
  const parent = uniq.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  // ponytail: O(n²) pairwise compare; fine for a shop's price list (hundreds of rows), bucket by brand if thousands.
  for (let i = 0; i < info.length; i++)
    for (let j = i + 1; j < info.length; j++)
      if (samePack(info[i].pack, info[j].pack) && similarTitles(info[i].tokens, info[j].tokens)) parent[find(j)] = find(i);
  const groups = new Map<number, string[]>();
  info.forEach((x, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), x.t]));
  return { groups: [...groups.values()].map((m) => groupOf(m)) };
}

export interface CatalogItem {
  sku?: string;
  title: string;
  category: string;
  packSize: PackSize | null;
  price?: number;
  inStock?: boolean;
}

export interface Substitute<T> {
  product: T;
  reason: string;
  /** New pack / old pack in base units: core multiplies the interval by it (code decides dates). */
  packRatio: number | null;
}

const brandOf = (title: string) => titleTokens(title)[0];

/** Candidates in the same category and similar pack (0.4×–2.5×), best first: same brand, closer pack, closer name. */
export function substituteCandidates<T extends CatalogItem>(product: CatalogItem, catalog: T[]): { item: T; ratio: number | null; score: number }[] {
  const base = packBase(product.packSize);
  const tokens = new Set(titleTokens(product.title));
  return catalog
    .filter((c) => c.inStock !== false && c.title !== product.title && (!product.sku || c.sku !== product.sku))
    .filter((c) => c.category.trim().toLowerCase() === product.category.trim().toLowerCase())
    .map((item) => {
      const b = packBase(item.packSize);
      const ratio = base && b && b.dim === base.dim ? b.v / base.v : null;
      const ct = titleTokens(item.title);
      const overlap = ct.filter((t) => tokens.has(t)).length / Math.max(ct.length, tokens.size, 1);
      const score = (brandOf(item.title) === brandOf(product.title) ? 3 : 0) + (ratio ? 2 * (1 - Math.abs(Math.log(ratio))) : 0) + overlap;
      return { item, ratio, score };
    })
    .filter((c) => (base ? c.ratio !== null && c.ratio >= 0.4 && c.ratio <= 2.5 : true))
    .sort((a, b) => b.score - a.score);
}

export function describeSubstitute(product: CatalogItem, item: CatalogItem, ratio: number | null): string {
  const parts = [brandOf(item.title) === brandOf(product.title) ? 'та же марка' : 'та же категория'];
  if (ratio && Math.abs(ratio - 1) > 1e-6) parts.push(`${formatPack(item.packSize)} вместо ${formatPack(product.packSize)}`);
  else if (item.packSize) parts.push(`та же фасовка ${formatPack(item.packSize)}`);
  return `«${product.title}» нет в наличии. Похожий товар: «${item.title}» — ${parts.join(', ')}.`;
}

export function suggestSubstituteFallback<T extends CatalogItem>(product: CatalogItem, catalog: T[]): Substitute<T> | null {
  const best = substituteCandidates(product, catalog)[0];
  return best ? { product: best.item, reason: describeSubstitute(product, best.item, best.ratio), packRatio: best.ratio } : null;
}
