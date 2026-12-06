// The web demo's sample price lists (apps/web src/cabinet/priceList.ts) and the exact AI inputs they
// lead to in importCatalog / maybeOffer (same cache keys). record.ts turns a live run into ai.json.
import { buildOffer } from '@regulyar/core';
import { norm, rowTitle, tidyTitle } from '../shops.ts';

export const SAMPLE_ROWS = [
  { Наименование: 'наполнитель комкующийся бентонит 10л', Цена: '890 руб', Категория: 'Наполнители', Наличие: 'да' },
  { Наименование: 'Наполнитель древесный 8 кг', Цена: '640', Категория: 'Наполнители', Наличие: 'да' },
  { Наименование: 'Корм сух. д/кошек индейка 2кг', Цена: '1 950,00', Категория: 'Корм', Наличие: 'нет' },
  { Наименование: 'Корм сух. д/кошек индейка 4кг', Цена: '3690', Категория: 'Корм', Наличие: 'да' },
  { Наименование: 'Влажный корм курица в соусе 85 г', Цена: '62', Категория: 'Корм', Наличие: 'да' },
  { Наименование: 'Пелёнки впитывающие 60х60 30 шт', Цена: '790', Категория: 'Гигиена', Наличие: 'да' },
  { Наименование: 'Шампунь для собак гипоаллергенный', Цена: '450', Категория: 'Гигиена', Наличие: 'да' },
  { Наименование: 'Когтеточка-столбик', Цена: '', Категория: 'Аксессуары', Наличие: 'да' },
  { Наименование: 'Наполнитель древесный 8 кг', Цена: '640', Категория: 'Наполнители', Наличие: 'да' },
];
export const SAMPLE_WATER = [
  { Наименование: 'Вода питьевая 19 л', Цена: '390', Категория: 'Вода' },
  { Наименование: 'Вода питьевая 5 л x2', Цена: '260', Категория: 'Вода' },
  { Наименование: 'Помпа механическая', Цена: '490', Категория: 'Оборудование' },
  { Наименование: 'Стаканчики бумажные 100 шт', Цена: '210', Категория: 'Расходники' },
];

/** What the tour offers: the past purchase + one storefront purchase of the same product (28 days apart). */
const OFFERED = [{ source: 'Корм сух. д/кошек индейка 4кг', price: 369000, pack: { value: 4, unit: 'kg' as const } }];

/** The exact AI inputs the web demo produces for its sample lists (same keys as importCatalog / maybeOffer). */
export function demoAiInputs(namesFor: (titles: string[]) => { groups: { members: string[]; canonicalTitle: string }[] } | null) {
  const out: { kind: string; input: unknown }[] = [];
  for (const rows of [SAMPLE_ROWS, SAMPLE_WATER]) {
    const strRows = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v)])));
    const titles = rows.map((r) => rowTitle(r as Record<string, string>)).filter(Boolean);
    out.push({ kind: 'cleanCatalog', input: { rows: strRows, defaultVatCode: 1 } }, { kind: 'normalizeProducts', input: titles });
    const names = namesFor(titles);
    for (const o of OFFERED) {
      if (!titles.includes(o.source)) continue;
      const g = names?.groups.find((x) => x.members.some((m) => norm(m) === norm(o.source)));
      const productTitle = tidyTitle(g?.canonicalTitle ?? o.source);
      const product = { id: 'p', shopId: 's', sku: 's', title: productTitle, normalizedKey: 'k', packSize: o.pack, price: o.price, inStock: true, category: '' };
      const offer = buildOffer({ buyerId: 'b', shopId: 's', productKey: 'k', unitsPerDay: o.pack.value / 28, confidence: 0.5, basedOn: 2, updatedAt: '' }, [{ productId: 'p', qty: 1 }], [product]);
      out.push({ kind: 'explainOffer', input: { productTitle, intervalDays: offer.intervalDays, budgetPerOrder: offer.budgetPerOrder, budgetPerMonth: offer.budgetPerMonth, basedOn: 2 } });
    }
  }
  return out;
}
