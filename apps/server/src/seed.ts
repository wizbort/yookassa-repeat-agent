// Demo data. Shop «Хвост и Миска» at start; «Родник 19» when the demo connects the second shop.
// scripts/seed-output.json (real test payments made via MCP by scripts/seed-demo.ts) supplies
// real payment ids, saved payment methods and intended purchase dates; without it the same
// history is generated offline with simulated ids.
import { existsSync, readFileSync } from 'node:fs';
import type { PackSize } from '@regulyar/core';
import { hashToken, newAdminToken } from './auth.ts';
import { logEvent, nowIso, type Ctx } from './ctx.ts';
import { insert, logPayment, newId, one, productsOf, savePaymentMethod, type MandateRow, type ProductRow, type ShopRow } from './db/repo.ts';
import { maybeOffer, recordPurchase } from './orders.ts';
import { addDays, encrypt } from './util.ts';

type P = [sku: string, title: string, key: string, pack: PackSize | null, rub: number, category: string, inStock?: boolean];
type ShopKey = 'pets' | 'water';

const SHOPS: Record<ShopKey, { name: string; category: 'pets' | 'water'; inviteCode: string; stockMode: 'auto' | 'manual'; products: P[] }> = {
  pets: {
    name: 'Хвост и Миска',
    category: 'pets',
    inviteCode: 'hvost',
    stockMode: 'auto',
    products: [
      ['RC-URI-2', 'Royal Canin Urinary S/O, 2 кг', 'rc-urinary', { value: 2, unit: 'kg' }, 2990, 'Корм для кошек'],
      ['RC-URI-4', 'Royal Canin Urinary S/O, 4 кг', 'rc-urinary', { value: 4, unit: 'kg' }, 5490, 'Корм для кошек'],
      ['LITTER-10', 'Наполнитель комкующийся, 10 л', 'litter-clump', { value: 10, unit: 'l' }, 890, 'Наполнители'],
      ['PP-MED-3', 'Purina Pro Plan Medium Adult, 3 кг', 'proplan-medium', { value: 3, unit: 'kg' }, 2550, 'Корм для собак'],
      ['DOG-12', 'Корм для собак средних пород, 12 кг', 'dog-medium', { value: 12, unit: 'kg' }, 6900, 'Корм для собак', false],
      ['DOG-15', 'Корм для собак средних пород, 15 кг', 'dog-medium', { value: 15, unit: 'kg' }, 8490, 'Корм для собак'],
      ['DENT-7', 'Лакомство дентальное, 7 шт', 'dental-treat', { value: 7, unit: 'pcs' }, 390, 'Лакомства'],
      ['TOY-MOUSE', 'Игрушка-мышь с кошачьей мятой', 'toy-mouse', null, 250, 'Игрушки'],
    ],
  },
  water: {
    name: 'Родник 19',
    category: 'water',
    inviteCode: 'rodnik',
    stockMode: 'manual',
    products: [
      ['W-19', 'Вода питьевая, 19 л', 'water-19', { value: 19, unit: 'l' }, 410, 'Вода'],
      ['W-5', 'Вода питьевая, 5 л', 'water-5', { value: 5, unit: 'l' }, 190, 'Вода'],
      ['PUMP', 'Помпа механическая', 'pump', null, 450, 'Аксессуары'],
      ['CUPS', 'Стаканчики, 100 шт', 'cups', { value: 100, unit: 'pcs' }, 150, 'Аксессуары'],
    ],
  },
};

type Line = [sku: string, qty: number];
type BuyerSeed = {
  key: string;
  name: string;
  email: string;
  shop: ShopKey;
  /** offline: simulated saved method; "pm_fail…" declines */
  pm: string;
  history: [daysAgo: number, lines: Line[]][];
  /** false: the offer appears live in the demo (next storefront purchase) */
  offer?: boolean;
  mandate?: { sku: string; qty: number; budgetPerOrder: number; budgetPerMonth: number; inDays: number; intervalDays: number };
};

// Same buyers and history as scripts/seed-demo.ts (anna, mikhail, olga, sergey) plus two scenario buyers.
const BUYERS: BuyerSeed[] = [
  { key: 'anna', name: 'Анна', email: 'anna.demo@example.com', shop: 'pets', pm: 'pm_demo_anna', offer: false, history: [[92, [['RC-URI-2', 1], ['LITTER-10', 1]]], [63, [['RC-URI-2', 1], ['LITTER-10', 1]]], [35, [['RC-URI-2', 2]]], [12, [['LITTER-10', 2], ['TOY-MOUSE', 1]]]], mandate: { sku: 'RC-URI-2', qty: 1, budgetPerOrder: 300000, budgetPerMonth: 600000, inDays: 9, intervalDays: 30 } },
  { key: 'mikhail', name: 'Михаил', email: 'mikhail.demo@example.com', shop: 'pets', pm: 'pm_demo_mikhail', history: [[70, [['PP-MED-3', 1]]], [47, [['PP-MED-3', 1], ['DENT-7', 1]]], [25, [['PP-MED-3', 1]]], [3, [['PP-MED-3', 1], ['DENT-7', 1]]]] },
  // the saved card declines → automatic retry, then «Повторить / Другая карта» (simulated)
  { key: 'maria', name: 'Мария', email: 'maria.demo@example.com', shop: 'pets', pm: 'pm_fail_maria', history: [[40, [['LITTER-10', 2]]], [20, [['LITTER-10', 2]]]], mandate: { sku: 'LITTER-10', qty: 2, budgetPerOrder: 300000, budgetPerMonth: 600000, inDays: 4, intervalDays: 20 } },
  // 12 kg is out of stock → 15 kg substitute with a new date; over the order budget → invoice link
  { key: 'irina', name: 'Ирина', email: 'irina.demo@example.com', shop: 'pets', pm: 'pm_demo_irina', history: [[80, [['DOG-12', 1]]], [38, [['DOG-12', 1]]]], mandate: { sku: 'DOG-12', qty: 1, budgetPerOrder: 750000, budgetPerMonth: 1500000, inDays: 5, intervalDays: 42 } },
  { key: 'olga', name: 'Ольга', email: 'olga.demo@example.com', shop: 'water', pm: 'pm_demo_olga', history: [[56, [['W-19', 2], ['PUMP', 1]]], [42, [['W-19', 2]]], [27, [['W-19', 2]]], [13, [['W-19', 2]]]], mandate: { sku: 'W-19', qty: 2, budgetPerOrder: 100000, budgetPerMonth: 300000, inDays: 4, intervalDays: 14 } },
  { key: 'sergey', name: 'Сергей', email: 'sergey.office.demo@example.com', shop: 'water', pm: 'pm_demo_sergey', history: [[35, [['W-19', 4], ['CUPS', 1]]], [24, [['W-19', 4]]], [12, [['W-19', 5]]], [2, [['W-19', 4], ['CUPS', 1]]]] },
];

interface SeedOutput {
  buyers?: Record<string, { paymentMethodId?: string; contact?: { email?: string }; payments?: { paymentId: string; status: string; intendedDate: string; items: { title: string; price: number; qty: number }[] }[] }>;
}

export function readSeedOutput(path: string): SeedOutput {
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return {};
  }
}

// Seed titles are spelled differently on purpose («RC Urinary 2кг», «Вода 19л»); match on word stems + pack size.
const stems = (t: string) => new Set(t.toLowerCase().replace(/ё/g, 'е').match(/[a-zа-я]{3,}/g)?.map((w) => w.slice(0, 3)) ?? []);
const ALIAS: Record<string, string> = { rc: 'roy', роя: 'roy', кан: 'can', уро: 'uri', ури: 'uri', про: 'pro', пла: 'pla', мед: 'med', эда: 'adu', бут: 'вод', воды: 'вод' };
const norm = (t: string) => new Set([...stems(t), ...(/\brc\b/i.test(t) ? ['roy'] : [])].map((s) => ALIAS[s] ?? s));
const packOf = (t: string) => /(\d+(?:[.,]\d+)?)\s*(кг|л|литр|шт)/i.exec(t)?.slice(1, 3).join('') ?? '';

export function matchProduct(title: string, catalog: ProductRow[]): ProductRow | undefined {
  const words = norm(title);
  const pack = packOf(title).replace('литр', 'л');
  let best: ProductRow | undefined;
  let score = 0;
  for (const p of catalog) {
    if (packOf(p.title) !== pack) continue;
    const s = [...norm(p.title)].filter((w) => words.has(w)).length;
    if (s > score) (best = p), (score = s);
  }
  return best;
}

function insertShop(ctx: Ctx, key: ShopKey, createdAt: string) {
  const s = SHOPS[key];
  const adminToken = newAdminToken();
  const shop: ShopRow = {
    id: newId(),
    name: s.name,
    category: s.category,
    taxSystemCode: 1,
    vatCode: 1,
    mcpToken: encrypt(ctx.config.defaultMcpToken, ctx.config.appSecret),
    inviteCode: s.inviteCode,
    stockMode: s.stockMode,
    ownerTelegramId: null,
    adminTokenHash: hashToken(adminToken),
    isDemo: true,
    createdAt,
  };
  insert(ctx.db, 'shops', shop);
  for (const [sku, title, normalizedKey, packSize, rubles, category, inStock = true] of s.products)
    insert(ctx.db, 'products', { id: newId(), shopId: shop.id, sku, title, normalizedKey, packSize, price: rubles * 100, inStock, category, description: '', paymentSubject: 'commodity', vatCode: null });
  return { shop, adminToken };
}

async function seedBuyers(ctx: Ctx, shopKey: ShopKey, shop: ShopRow, out: SeedOutput) {
  const now = nowIso(ctx);
  const catalog = ctx.db.all<{ id: string }>('SELECT id FROM products WHERE shop_id = ?', shop.id).map((r) => one<ProductRow>(ctx.db, 'SELECT * FROM products WHERE id = ?', r.id)!);
  const bySku = new Map(catalog.map((p) => [p.sku, p]));
  for (const b of BUYERS.filter((x) => x.shop === shopKey)) {
    const real = out.buyers?.[b.key];
    const buyerId = newId();
    insert(ctx.db, 'buyers', { id: buyerId, telegramId: null, name: b.name, contact: { email: real?.contact?.email ?? b.email }, createdAt: addDays(now, -100) });
    insert(ctx.db, 'memberships', { buyerId, shopId: shop.id, joinedAt: addDays(now, -100) });
    const pm = real?.paymentMethodId ?? b.pm;
    savePaymentMethod(ctx.db, buyerId, shop.id, pm);

    const history = real?.payments?.filter((p) => p.status === 'succeeded').length
      ? real.payments
          .filter((p) => p.status === 'succeeded')
          .map((p) => ({
            at: new Date(`${p.intendedDate}T09:00:00Z`).toISOString(),
            paymentId: p.paymentId,
            items: p.items.flatMap((i) => {
              const prod = matchProduct(i.title, catalog);
              return prod ? [{ productId: prod.id, qty: i.qty, price: i.price }] : [];
            }),
          }))
      : b.history.map(([daysAgo, lines]) => ({
          at: addDays(now, -daysAgo),
          paymentId: null as string | null,
          items: lines.map(([sku, qty]) => ({ productId: bySku.get(sku)!.id, qty, price: bySku.get(sku)!.price })),
        }));
    for (const h of history.sort((x, y) => x.at.localeCompare(y.at))) {
      if (!h.items.length) continue;
      const p = recordPurchase(ctx, { shopId: shop.id, buyerId, paymentId: h.paymentId, items: h.items, paidAt: h.at, source: 'import' });
      if (h.paymentId) logPayment(ctx.db, { id: h.paymentId, kind: 'initial', buyerId, shopId: shop.id, orderId: null, amount: p.total, status: 'succeeded', createdAt: h.at });
    }
    if (b.mandate) {
      const prod = bySku.get(b.mandate.sku)!;
      const m: MandateRow = {
        id: newId(),
        shopId: shop.id,
        buyerId,
        productKey: prod.normalizedKey,
        items: [{ productId: prod.id, qty: b.mandate.qty }],
        budgetPerOrder: b.mandate.budgetPerOrder,
        budgetPerMonth: b.mandate.budgetPerMonth,
        paymentMethodId: pm,
        status: 'active',
        autoConfirm: false,
        nextOrderAt: addDays(now, b.mandate.inDays),
        intervalDays: b.mandate.intervalDays,
        explanation: '',
        createdAt: addDays(now, -15),
      };
      insert(ctx.db, 'mandates', m);
    } else if (b.offer !== false) await maybeOffer(ctx, buyerId, shop.id);
  }
  return !!out.buyers;
}

export async function seedDemo(ctx: Ctx, out: SeedOutput = {}, opts: { water?: boolean } = {}) {
  if (one(ctx.db, `SELECT id FROM shops WHERE invite_code = 'hvost'`)) return false;
  const { shop, adminToken } = insertShop(ctx, 'pets', addDays(nowIso(ctx), -90));
  logEvent(ctx, 'shop', 'shop.connected', `Магазин «${shop.name}» подключён: токен ЮKassa + прайс, наличие из МойСклада`, { category: shop.category, stockMode: shop.stockMode }, { shopId: shop.id });
  logEvent(ctx, 'agent', 'catalog.cleaned', `ИИ разобрал прайс: ${SHOPS.pets.products.length} товаров, фасовка и данные для чека извлечены`, {}, { shopId: shop.id });
  const real = await seedBuyers(ctx, 'pets', shop, out);
  logEvent(ctx, 'system', 'demo.seeded', `Демо: «${shop.name}», история покупок ${real ? 'из реальных тестовых платежей ЮKassa' : 'смоделирована'}`, { real }, { shopId: shop.id });
  if (opts.water) await connectSecondShop(ctx, out);
  return { shop, adminToken };
}

/** Demo step 6: the water shop connects (token + price list) and its buyers' history comes along. */
export async function connectSecondShop(ctx: Ctx, out: SeedOutput = {}) {
  const existing = one<ShopRow>(ctx.db, `SELECT * FROM shops WHERE invite_code = 'rodnik'`);
  if (existing) return existing;
  const { shop } = insertShop(ctx, 'water', nowIso(ctx));
  logEvent(ctx, 'shop', 'shop.connected', `Второй магазин «${shop.name}» подключён за 30 секунд: токен ЮKassa + прайс → витрина и ссылка-приглашение`, { category: shop.category, second: true }, { shopId: shop.id });
  await seedBuyers(ctx, 'water', shop, out);
  return shop;
}

/**
 * DEMO_MODE shortcut for people trying the bot in ANY shop: one purchase a month ago of the shop's
 * most regular-looking product, so a single storefront purchase of it is the 2nd restock and the
 * agent proposes a mandate. Only for a buyer with no purchases there yet.
 * Returns the title to buy again, or null.
 */
export function demoPastPurchase(ctx: Ctx, buyerId: string, shopId: string): string | null {
  if (!ctx.config.demoMode) return null;
  if (one(ctx.db, 'SELECT id FROM purchases WHERE buyer_id = ? AND shop_id = ?', buyerId, shopId)) return null;
  const catalog = productsOf(ctx.db, shopId).filter((p) => p.inStock);
  const bySku = (sku: string) => catalog.find((p) => p.sku === sku);
  // the seeded pet shop: the same basket as its other buyers; elsewhere the first packed product
  const picked = [bySku('RC-URI-2'), bySku('LITTER-10')].filter((p): p is ProductRow => !!p);
  // a good «привозить, когда заканчивается» story: food by the kg, then litter/water, then the priciest packed product
  const text = (p: ProductRow) => `${p.title} ${p.category}`.toLowerCase();
  const byPrice = [...catalog].sort((a, b) => b.price - a.price);
  const main =
    picked[0] ??
    byPrice.find((p) => /корм/.test(text(p)) && p.packSize?.unit === 'kg') ??
    byPrice.find((p) => /наполнител|вода|воды/.test(text(p))) ??
    byPrice.find((p) => p.packSize) ??
    byPrice[0];
  if (!main) return null;
  const items = (picked.length ? picked : [main]).map((p) => ({ productId: p.id, qty: 1, price: p.price }));
  recordPurchase(ctx, { shopId, buyerId, paymentId: null, items, paidAt: addDays(nowIso(ctx), -28), source: 'import' });
  logEvent(ctx, 'system', 'demo.past_purchase', `Демо: покупателю добавлена прошлая покупка «${main.title}» месяц назад`, {}, { shopId, buyerId });
  return main.title;
}
