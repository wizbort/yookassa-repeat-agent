import { randomBytes } from 'node:crypto';
import type { Buyer, BuyerContact, ShopCategory } from '@regulyar/core';
import { forecastDemand } from '@regulyar/core';
import { cleanCatalogFallback, productKey } from '@regulyar/ai';
import { buyerToken, hashToken, newAdminToken } from './auth.ts';
import { logEvent, nowIso, yk, type Ctx } from './ctx.ts';
import {
  buyerByTelegram,
  insert,
  isMember,
  many,
  newId,
  one,
  productById,
  productsOf,
  shopByInvite,
  shopById,
  update,
  type EventRow,
  type MandateRow,
  type OrderRow,
  type ProductRow,
  type ShopRow,
} from './db/repo.ts';
import { aiCached } from './aicache.ts';
import { HttpError } from './errors.ts';
import { DAY, encrypt, parseCsv, rub } from './util.ts';

export { HttpError };
export const CATEGORIES: ShopCategory[] = ['pets', 'water', 'coffee', 'supplements', 'other'];

export const webJoinUrl = (ctx: Ctx, shop: ShopRow) => `${ctx.config.publicUrl}/s/${shop.inviteCode}`;
export const inviteUrl = (ctx: Ctx, shop: ShopRow) =>
  ctx.config.botUsername ? `https://t.me/${ctx.config.botUsername}?start=${shop.inviteCode}` : webJoinUrl(ctx, shop);

/** Shop as the API returns it: no token, no admin hash. */
export const shopPublic = (ctx: Ctx, s: ShopRow) => ({
  id: s.id,
  name: s.name,
  category: s.category,
  taxSystemCode: s.taxSystemCode,
  vatCode: s.vatCode,
  inviteCode: s.inviteCode,
  stockMode: s.stockMode,
  createdAt: s.createdAt,
  inviteUrl: inviteUrl(ctx, s),
  webUrl: webJoinUrl(ctx, s),
  isTest: !!s.isDemo,
});

export const hasContact = (b: Buyer) => !!((b.contact as { email?: string }).email || (b.contact as { phone?: string }).phone);

export type RawRow = Record<string, string | number | null | undefined>;

/** ai.productKey can return '' (e.g. «Вода питьевая 19 л»); then the title without pack size is the key. */
export const keyOf = (title: string) =>
  productKey(title) || title.toLowerCase().replace(/ё/g, 'е').replace(/\d+(?:[.,]\d+)?\s*(кг|г|л|мл|шт|литр\S*)?/g, ' ').replace(/[^a-zа-я]+/g, '-').replace(/^-|-$/g, '');

export const norm = (t: string) => t.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
/** «было: …» only when the words changed, not just spaces or commas */
const bare = (t: string) => norm(t).replace(/[\s,.]/g, '');
const TITLE_COL = /наимен|назван|товар|номенклат|name|title|product|позиция|продукт/i;

/** Title cell of a raw price-list row (same columns cleanCatalog reads), for the parallel naming pass. */
const IMAGE_COL = /^(фото|фотография|изображение|картинка|image|imageurl|image_url|photo|picture)$/i;
/** http(s) only, ≤ 1000 chars; anything else is no picture (the web draws a category illustration). */
export const imageUrlOf = (v: unknown) => (typeof v === 'string' && /^https?:\/\/\S+$/i.test(v.trim()) && v.trim().length <= 1000 ? v.trim() : null);

export const rowTitle = (r: Record<string, string>) =>
  Object.entries(r).find(([k, v]) => TITLE_COL.test(k) && v.trim())?.[1] ??
  Object.values(r).reduce((a, v) => (/[a-zа-я]/i.test(v) && v.length > a.length ? v : a), '');

/** «Корм сухой для кошек индейка 2 кг» → «Корм сухой для кошек индейка, 2 кг»: capital letter, comma before the pack. */
export const tidyTitle = (t: string) => {
  const s = t.trim().replace(/\s+/g, ' ').replace(/,?\s+(\d+(?:[.,]\d+)?\s*(?:кг|г|л|мл|шт)\.?)$/i, ', $1');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/**
 * Price list → storefront. Two AI passes run in parallel: cleanCatalog (prices, packs, categories,
 * receipt fields) and normalizeProducts (clean names; the same product under different spellings
 * → one group). Exact/near duplicates (same group + same pack) are merged with a warning; the
 * original title stays in sourceTitle.
 */
export async function importCatalog(ctx: Ctx, shop: ShopRow, input: { csv?: string; rows?: RawRow[] }) {
  const raw = input.rows ?? (input.csv ? parseCsv(input.csv) : []);
  const allRows = raw.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === null || v === undefined ? '' : String(v)])));
  const rows = allRows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !IMAGE_COL.test(k.trim()))));
  if (!rows.length) throw new HttpError(400, 'Пустой прайс: нужна таблица с заголовком (название, цена, …)');
  const titles = rows.map(rowTitle).filter(Boolean);
  // pictures by row title (cleanCatalog keeps the row's title; picture columns are not sent to the AI)
  const imageByTitle = new Map(allRows.map((r) => [norm(rowTitle(r)), imageUrlOf(Object.entries(r).find(([k]) => IMAGE_COL.test(k.trim()))?.[1])]));
  const naming = aiCached(ctx, 'normalizeProducts', titles, () => ctx.ports.ai.normalizeProducts(titles), Number(process.env.AI_CATALOG_NAMES_TIMEOUT_MS) || 20_000);
  // cached by content (the demo's sample list is warmed at start-up); the code parser if the LLM is too slow
  const catalogInput = { rows, defaultVatCode: shop.vatCode };
  const cleaning = aiCached(ctx, 'cleanCatalog', catalogInput, () => ctx.ports.ai.cleanCatalog(rows, { defaultVatCode: shop.vatCode }), Number(process.env.AI_CATALOG_TIMEOUT_MS) || 25_000).then(
    (r) => r ?? { result: cleanCatalogFallback(rows, { defaultVatCode: shop.vatCode }), source: 'fallback' as const },
  );
  const [{ result, source }, names] = await Promise.all([cleaning, naming]);

  // member title → its group (canonical name + shared key)
  const groupOf = new Map<string, { key: string; canonicalTitle: string; i: number }>();
  names?.result.groups.forEach((g, i) => g.members.forEach((m) => groupOf.set(norm(m), { key: g.key, canonicalTitle: g.canonicalTitle, i })));
  const warnings = result.warnings.map((message) => ({ row: Number(/\d+/.exec(message)?.[0] ?? 0), message }));
  const seen = new Map<string, string>();
  let merged = 0;
  ctx.db.tx(() => {
    result.products.forEach((p, n) => {
      const g = groupOf.get(norm(p.title));
      const title = tidyTitle(names?.source === 'llm' && g?.canonicalTitle ? g.canonicalTitle : p.title);
      const normalizedKey = (g?.key || keyOf(title)) ?? keyOf(title);
      const dupKey = `${g ? `g${g.i}` : normalizedKey}|${JSON.stringify(p.packSize)}`;
      if (seen.has(dupKey)) {
        merged++;
        warnings.push({ row: n + 1, message: `«${p.title}» — тот же товар, что «${seen.get(dupKey)}»: объединили в одну карточку` });
        return;
      }
      seen.set(dupKey, title);
      const row = {
        sku: p.sku,
        title,
        sourceTitle: bare(title) !== bare(p.title) ? p.title : null,
        imageUrl: imageByTitle.get(norm(p.title)) ?? null,
        normalizedKey,
        packSize: p.packSize,
        price: p.price,
        category: p.category,
        description: p.description,
        paymentSubject: p.paymentSubject,
        vatCode: p.vatCode,
      };
      const existing = one<ProductRow>(ctx.db, 'SELECT * FROM products WHERE shop_id = ? AND sku = ?', shop.id, p.sku);
      if (existing) update(ctx.db, 'products', existing.id, row);
      else insert(ctx.db, 'products', { id: newId(), shopId: shop.id, inStock: true, ...row });
    });
  });
  const renamed = result.products.length - merged;
  logEvent(
    ctx,
    'agent',
    'catalog.cleaned',
    `ИИ разобрал прайс: ${renamed} товаров из ${rows.length} строк${merged ? `, ${merged} дубл. объединено` : ''}, названия приведены к виду витрины`,
    { products: renamed, merged, source, namesSource: names?.source ?? 'timeout' },
    { shopId: shop.id },
  );
  return { products: productsOf(ctx.db, shop.id), warnings };
}

export async function createShop(
  ctx: Ctx,
  input: { name: string; category: ShopCategory; token?: string; demoToken?: boolean; stockMode?: 'auto' | 'manual'; ownerTelegramId?: number | null; csv?: string; rows?: RawRow[]; isDemo?: boolean; inviteCode?: string },
) {
  const name = input.name?.trim();
  if (!name) throw new HttpError(400, 'Нужно название магазина');
  if (!CATEGORIES.includes(input.category)) throw new HttpError(400, `Категория: одна из ${CATEGORIES.join(', ')}`);
  const token = input.demoToken ? '' : (input.token?.trim() ?? '');
  // DEMO_MODE without a token: a test shop on the server's own YooKassa test token (never echoed)
  const testShop = !!input.isDemo || (ctx.config.demoMode && !token);
  // Token check = get_payments; its count goes back as check.payments («ЮKassa отвечает, найдено N платежей»).
  // A test shop is checked with the server's token; that one failing does not block the demo.
  const checkToken = token || (testShop ? ctx.config.defaultMcpToken : '');
  let check: { payments: number; more: boolean } | null = null;
  if (checkToken && ctx.ports.isLive(checkToken)) {
    try {
      const page = await ctx.ports.yookassa(checkToken).getPayments({ limit: 100 });
      check = { payments: page.items.length, more: !!page.nextCursor };
    } catch {
      if (token) throw new HttpError(400, 'Токен ЮKassa не подошёл: проверьте его в личном кабинете');
    }
  }
  const adminToken = newAdminToken();
  const shop: ShopRow = {
    id: newId(),
    name: name.slice(0, 80),
    category: input.category,
    taxSystemCode: 1,
    vatCode: 1,
    mcpToken: encrypt(token, ctx.config.appSecret),
    inviteCode: input.inviteCode ?? randomBytes(6).toString('base64url'),
    stockMode: input.stockMode ?? 'auto',
    ownerTelegramId: input.ownerTelegramId ?? null,
    adminTokenHash: hashToken(adminToken),
    isDemo: testShop,
    createdAt: nowIso(ctx),
  };
  insert(ctx.db, 'shops', shop);
  // the key check (get_payments) ran before the shop existed: log it now so the shop's MCP list shows it
  if (check)
    logEvent(ctx, 'system', 'mcp.call', '', { tool: 'get_payments', args: 'проверка ключа ЮKassa', status: 'succeeded', amount: undefined, real: true, found: check.payments }, { shopId: shop.id });
  logEvent(ctx, 'shop', 'shop.connected', `Магазин «${shop.name}» подключён: токен ЮKassa${token ? ' проверен и зашифрован' : testShop ? ' — тестовый магазин ЮKassa' : ' — офлайн'}, ${shop.stockMode === 'auto' ? 'наличие из МойСклада' : 'наличие подтверждает магазин'}`, { category: shop.category, stockMode: shop.stockMode }, { shopId: shop.id });
  const catalog = input.csv || input.rows?.length ? await importCatalog(ctx, shop, input) : undefined;
  return { shop: shopPublic(ctx, shop), inviteUrl: inviteUrl(ctx, shop), adminToken, catalog, check };
}

export function cleanContact(c: { email?: unknown; phone?: unknown } | undefined): BuyerContact | null {
  const email = typeof c?.email === 'string' ? c.email.trim() : '';
  const phone = typeof c?.phone === 'string' ? c.phone.replace(/[^\d+]/g, '') : '';
  if (email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) throw new HttpError(400, 'Некорректный email');
    return { email };
  }
  if (phone) {
    if (!/^\+?\d{10,15}$/.test(phone)) throw new HttpError(400, 'Некорректный телефон');
    const digits = phone.replace('+', '');
    return { phone: digits.length === 11 && digits.startsWith('8') ? '7' + digits.slice(1) : digits };
  }
  return null;
}

export function setContact(ctx: Ctx, buyerId: string, input: { email?: unknown; phone?: unknown }): Buyer {
  const contact = cleanContact(input);
  if (!contact) throw new HttpError(400, 'Нужен email или телефон для чека');
  update(ctx.db, 'buyers', buyerId, { contact });
  logEvent(ctx, 'buyer', 'buyer.contact', 'Покупатель указал контакт для чеков 54-ФЗ', {}, { buyerId });
  return one<Buyer>(ctx.db, 'SELECT * FROM buyers WHERE id = ?', buyerId)!;
}

export function joinShop(ctx: Ctx, code: string, b: { buyer?: Buyer; telegramId?: number | null; name?: string; contact?: { email?: unknown; phone?: unknown } }) {
  const shop = shopByInvite(ctx.db, code);
  if (!shop) throw new HttpError(404, 'Приглашение не найдено');
  let buyer = b.buyer ?? (b.telegramId ? buyerByTelegram(ctx.db, b.telegramId) : undefined);
  const contact = cleanContact(b.contact);
  if (!buyer) {
    buyer = { id: newId(), telegramId: b.telegramId ?? null, name: String(b.name ?? '').trim().slice(0, 60) || 'Покупатель', contact: (contact ?? {}) as BuyerContact, createdAt: nowIso(ctx) };
    insert(ctx.db, 'buyers', buyer);
  } else if (contact) buyer = setContact(ctx, buyer.id, contact);
  if (!isMember(ctx.db, buyer.id, shop.id)) {
    insert(ctx.db, 'memberships', { buyerId: buyer.id, shopId: shop.id, joinedAt: nowIso(ctx) });
    logEvent(ctx, 'buyer', 'buyer.joined', `Новый покупатель «${shop.name}» по ссылке-приглашению (${buyer.name})`, {}, { shopId: shop.id, buyerId: buyer.id });
  }
  return { buyer, shop: shopPublic(ctx, shop), token: buyerToken(buyer.id, ctx.config.appSecret) };
}

export function buyerShops(ctx: Ctx, buyerId: string) {
  return many<ShopRow>(ctx.db, 'SELECT s.* FROM shops s JOIN memberships m ON m.shop_id = s.id WHERE m.buyer_id = ? ORDER BY m.joined_at', buyerId).map((s) => shopPublic(ctx, s));
}

export function requireMember(ctx: Ctx, buyerId: string, shopId: string) {
  if (!isMember(ctx.db, buyerId, shopId)) throw new HttpError(403, 'Вы не подключены к этому магазину');
}

const UNIT = { kg: 'кг', l: 'л', pcs: 'шт' } as const;

export function orderView(ctx: Ctx, o: OrderRow & { buyerName?: string }) {
  return {
    ...o,
    buyerName: o.buyerName ?? one<{ name: string }>(ctx.db, 'SELECT name FROM buyers WHERE id = ?', o.buyerId)?.name ?? '',
    itemsText: o.items.map((i) => `${productById(ctx.db, i.productId)?.title ?? 'Товар'} × ${i.qty}`).join(', '),
  };
}

export function dashboard(ctx: Ctx, shopId: string) {
  const shop = shopById(ctx.db, shopId);
  if (!shop) throw new HttpError(404, 'Магазин не найден');
  const now = ctx.clock.now();
  const products = productsOf(ctx.db, shopId);
  const title = new Map(products.map((p) => [p.id, p.title]));
  const mandates = many<MandateRow & { buyerName: string }>(
    ctx.db,
    `SELECT m.*, b.name AS buyer_name FROM mandates m JOIN buyers b ON b.id = m.buyer_id WHERE m.shop_id = ? AND m.status != 'cancelled' ORDER BY m.next_order_at`,
    shopId,
  );
  const orders = many<OrderRow & { buyerName: string }>(
    ctx.db,
    `SELECT o.*, b.name AS buyer_name FROM orders o JOIN buyers b ON b.id = o.buyer_id
     WHERE o.shop_id = ? AND o.status IN ('scheduled','reminded','confirmed','stock_confirmed','charging','failed','invoiced','paid','delivering')
     ORDER BY o.scheduled_for`,
    shopId,
  );
  const forecast = forecastDemand(mandates, [], products, now, 30);
  // The next order of every active mandate, even just past the 30-day window: right after
  // «Подтверждаю» the next delivery is ~a month out and the cabinet must still show it.
  const inWindow = new Set(forecast.orders.map((o) => o.mandateId));
  const nextMandateOrders = mandates
    .filter((m) => m.status === 'active')
    .map((m) => {
      const open = orders.find((o) => o.mandateId === m.id && ['scheduled', 'reminded', 'confirmed', 'stock_confirmed', 'charging', 'failed', 'invoiced'].includes(o.status));
      const total = open?.total ?? m.items.reduce((sum, i) => sum + (products.find((p) => p.id === i.productId)?.price ?? 0) * i.qty, 0);
      return { mandateId: m.id, buyerName: m.buyerName, date: open?.scheduledFor ?? m.nextOrderAt, total, products: m.items.map((i) => title.get(i.productId) ?? '').join(', ') };
    })
    .filter((n) => n.date && n.total > 0)
    .sort((a, b) => a.date!.localeCompare(b.date!));
  const beyond = nextMandateOrders.filter((n) => !inWindow.has(n.mandateId));
  const days = Array.from({ length: 30 }, (_, i) => ({ date: new Date(now.getTime() + i * DAY).toISOString().slice(0, 10), revenue: 0, orders: 0 }));
  for (const o of forecast.orders) {
    const d = days.find((x) => x.date === o.date.slice(0, 10));
    if (d) (d.revenue += o.total), d.orders++;
  }
  const lost = ctx.db.get<{ n: number; sum: number }>(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS sum FROM orders WHERE shop_id = ? AND note = 'stock_timeout'`, shopId)!;
  const events = many<EventRow>(
    ctx.db,
    `SELECT * FROM events WHERE shop_id = ? AND json_extract(payload, '$.title') IS NOT NULL ORDER BY at DESC, rowid DESC LIMIT 30`,
    shopId,
  ).map(({ shopId: _s, buyerId: _b, orderId: _o, ...e }) => e);

  return {
    shop: shopPublic(ctx, shop),
    regularBuyers: mandates.map((m) => {
      const perOrder = m.items.reduce((s, i) => s + (products.find((p) => p.id === i.productId)?.price ?? 0) * i.qty, 0);
      return {
        buyerId: m.buyerId,
        name: m.buyerName,
        products: m.items.map((i) => title.get(i.productId) ?? '').join(', '),
        intervalDays: m.intervalDays,
        nextOrderAt: m.nextOrderAt,
        mandateStatus: m.status,
        monthlyRevenue: m.status === 'active' ? Math.round((perOrder * 30) / Math.max(1, m.intervalDays)) : 0,
      };
    }),
    upcomingOrders: orders.map((o) => orderView(ctx, o)),
    forecast: days.map((d) => ({ ...d, date: `${d.date}T00:00:00.000Z` })),
    // 30-day forecast + the next order of mandates whose next delivery is just past the window
    forecastRevenue: forecast.revenue + beyond.reduce((sum, n) => sum + n.total, 0),
    forecastOrders: forecast.orders.length + beyond.length,
    nextMandateOrders,
    forecastDemand: forecast.byProduct.map((p) => ({ title: p.title, qty: Math.round(p.units * 10) / 10, unit: UNIT[p.unit], packs: p.qty, revenue: p.revenue })),
    pendingStock: orders.filter((o) => o.status === 'confirmed' && o.stockDeadlineAt).map((o) => orderView(ctx, o)),
    events,
    // upsell for shops without inventory sync (concept 2.4 §14)
    lostByStockTimeout: { orders: lost.n, revenue: lost.sum, text: lost.n ? `${lost.n} заказ(ов) на ${rub(lost.sum)} отменены: наличие не подтвердили вовремя. С МойСкладом — автоматически.` : '' },
  };
}

const UNITS = ['kg', 'g', 'l', 'pcs'];

/** Storefront editing by the shop: title, price, stock, pack size. The product key stays (history and mandates rely on it). */
export function editProduct(ctx: Ctx, shopId: string, productId: string, b: Record<string, unknown>) {
  const p = productById(ctx.db, productId);
  if (!p || p.shopId !== shopId || p.hidden) throw new HttpError(404, 'Товар не найден');
  const patch: Partial<ProductRow> = {};
  if (b.title !== undefined) {
    if (typeof b.title !== 'string' || !b.title.trim() || b.title.length > 200) throw new HttpError(400, 'Название: от 1 до 200 символов');
    patch.title = b.title.trim();
  }
  if (b.price !== undefined) {
    if (!Number.isInteger(b.price) || (b.price as number) < 1 || (b.price as number) > 100_000_000) throw new HttpError(400, 'Цена — целое число копеек');
    patch.price = b.price as number;
  }
  if (b.inStock !== undefined) {
    if (typeof b.inStock !== 'boolean') throw new HttpError(400, 'inStock: true или false');
    patch.inStock = b.inStock;
  }
  if (b.imageUrl !== undefined) {
    const url = b.imageUrl === null ? null : imageUrlOf(b.imageUrl);
    if (b.imageUrl !== null && !url) throw new HttpError(400, 'Картинка: ссылка http(s) до 1000 символов или null');
    patch.imageUrl = url;
  }
  if (b.packSize !== undefined) {
    const ps = b.packSize as { value?: unknown; unit?: unknown } | null;
    if (ps !== null && (typeof ps !== 'object' || typeof ps.value !== 'number' || !(ps.value > 0) || !UNITS.includes(String(ps.unit))))
      throw new HttpError(400, 'Фасовка: { value > 0, unit: kg | g | l | pcs } или null');
    patch.packSize = ps === null ? null : { value: ps.value as number, unit: ps.unit as 'kg' | 'g' | 'l' | 'pcs' };
  }
  update(ctx.db, 'products', p.id, patch);
  logEvent(ctx, 'shop', 'catalog.edited', `Магазин поправил витрину: «${patch.title ?? p.title}»`, { fields: Object.keys(patch) }, { shopId });
  return productById(ctx.db, p.id)!;
}

/** Hard delete when nothing refers to the product; otherwise hidden (history and mandates keep their titles). */
export function deleteProduct(ctx: Ctx, shopId: string, productId: string) {
  const p = productById(ctx.db, productId);
  if (!p || p.shopId !== shopId || p.hidden) throw new HttpError(404, 'Товар не найден');
  const like = `%${p.id}%`;
  const used = ctx.db.get(
    `SELECT 1 FROM purchases WHERE items LIKE ? UNION SELECT 1 FROM orders WHERE items LIKE ? UNION SELECT 1 FROM mandates WHERE items LIKE ? LIMIT 1`,
    like,
    like,
    like,
  );
  if (used) update(ctx.db, 'products', p.id, { hidden: true, inStock: false });
  else ctx.db.run('DELETE FROM products WHERE id = ?', p.id);
  logEvent(ctx, 'shop', 'catalog.edited', `Магазин убрал с витрины «${p.title}»`, {}, { shopId });
  return { ok: true, hidden: !!used };
}

/** DEMO_MODE step 1 of 3 (bot and web inbox say the same). */
export function demoStep1Text(shop: ShopRow, again: string | null) {
  const what = shop.category === 'pets' ? 'корм' : shop.category === 'water' ? 'воду' : 'товар';
  return (
    `Вы — покупатель магазина «${shop.name}»${again ? `; для демо месяц назад вы уже купили «${again}»` : ''}.\n` +
    `Регуляр заметит, что вы покупаете регулярно, и предложит привозить ${what}, когда заканчивается.\n` +
    `Шаг 1 из 3: купите ${again ? `«${again}» ещё раз` : what} на витрине. Тестовая карта 5555 5555 5555 4444, любой срок и CVC.`
  );
}
