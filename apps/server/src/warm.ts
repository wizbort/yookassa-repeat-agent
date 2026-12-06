// DEMO_MODE: warm the AI cache for the web onboarding's sample price lists (apps/web
// src/cabinet/priceList.ts), so the first tour after a deploy shows AI names and AI offer text
// instantly. Same inputs as importCatalog / maybeOffer → same cache keys.
import { buildOffer } from '@regulyar/core';
import { aiCached } from './aicache.ts';
import type { Ctx } from './ctx.ts';
import { norm, rowTitle, tidyTitle } from './shops.ts';

const SAMPLE_ROWS = [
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
const SAMPLE_WATER = [
  { Наименование: 'Вода питьевая 19 л', Цена: '390', Категория: 'Вода' },
  { Наименование: 'Вода питьевая 5 л x2', Цена: '260', Категория: 'Вода' },
  { Наименование: 'Помпа механическая', Цена: '490', Категория: 'Оборудование' },
  { Наименование: 'Стаканчики бумажные 100 шт', Цена: '210', Категория: 'Расходники' },
];

/** What the tour offers: the past purchase + one storefront purchase of the same product (28 days apart). */
const OFFERED = [{ source: 'Корм сух. д/кошек индейка 4кг', price: 369000, pack: { value: 4, unit: 'kg' as const } }];

export async function warmDemoAi(ctx: Ctx) {
  for (const rows of [SAMPLE_ROWS, SAMPLE_WATER]) {
    const titles = rows.map((r) => rowTitle(r as Record<string, string>)).filter(Boolean);
    const strRows = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v)])));
    const catalog = aiCached(ctx, 'cleanCatalog', { rows: strRows, defaultVatCode: 1 }, () => ctx.ports.ai.cleanCatalog(strRows, { defaultVatCode: 1 }), 90_000);
    const names = await aiCached(ctx, 'normalizeProducts', titles, () => ctx.ports.ai.normalizeProducts(titles), 60_000);
    await catalog;
    for (const o of OFFERED) {
      if (!titles.includes(o.source)) continue;
      const g = names?.source === 'llm' ? names.result.groups.find((x) => x.members.some((m) => norm(m) === norm(o.source))) : undefined;
      const productTitle = tidyTitle(g?.canonicalTitle ?? o.source);
      const product = { id: 'p', shopId: 's', sku: 's', title: productTitle, normalizedKey: 'k', packSize: o.pack, price: o.price, inStock: true, category: '' };
      const offer = buildOffer({ buyerId: 'b', shopId: 's', productKey: 'k', unitsPerDay: o.pack.value / 28, confidence: 0.5, basedOn: 2, updatedAt: '' }, [{ productId: 'p', qty: 1 }], [product]);
      const input = { productTitle, intervalDays: offer.intervalDays, budgetPerOrder: offer.budgetPerOrder, budgetPerMonth: offer.budgetPerMonth, basedOn: 2 };
      await aiCached(ctx, 'explainOffer', input, () => ctx.ports.ai.explainOffer(input), 60_000);
    }
  }
}
