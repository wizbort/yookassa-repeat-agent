import { randomBytes } from 'node:crypto';
import type { Buyer, BuyerContact, ShopCategory } from '@regulyar/core';
import { logEvent, nowIso, publicShop, type Ctx } from './ctx.ts';
import {
  buyerById,
  buyerByTelegram,
  insert,
  many,
  newId,
  one,
  productsOf,
  shopByInvite,
  shopById,
  update,
  type MandateRow,
  type OrderRow,
  type ProductRow,
  type ShopRow,
} from './db/repo.ts';
import { encrypt, addDays, parseCsv } from './util.ts';

export const CATEGORIES: ShopCategory[] = ['pets', 'water', 'coffee', 'supplements', 'other'];

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function shopLinks(ctx: Ctx, shop: ShopRow) {
  return {
    telegram: ctx.config.botUsername ? `https://t.me/${ctx.config.botUsername}?start=${shop.inviteCode}` : null,
    web: `${ctx.config.publicUrl}/join/${shop.inviteCode}`,
    storefront: `${ctx.config.publicUrl}/shop/${shop.id}`,
  };
}

export async function importCatalog(ctx: Ctx, shopId: string, input: { csv?: string; rows?: Record<string, string>[] }) {
  const rows = input.rows ?? (input.csv ? parseCsv(input.csv) : []);
  if (!rows.length) throw new HttpError(400, 'Пустой прайс: нужен CSV с заголовком (название;цена;…)');
  const { result, source } = await ctx.ports.ai.cleanCatalog(rows);
  ctx.db.tx(() => {
    for (const p of result) {
      const existing = one<ProductRow>(ctx.db, 'SELECT * FROM products WHERE shop_id = ? AND sku = ?', shopId, p.sku);
      if (existing) update(ctx.db, 'products', existing.id, { ...p });
      else insert(ctx.db, 'products', { id: newId('p'), shopId, ...p });
    }
  });
  logEvent(ctx, 'agent', 'catalog.cleaned', { rows: rows.length, products: result.length, source }, { shopId });
  return productsOf(ctx.db, shopId);
}

export async function createShop(
  ctx: Ctx,
  input: {
    name: string;
    category: ShopCategory;
    token?: string;
    stockMode?: 'auto' | 'manual';
    ownerTelegramId?: number | null;
    taxSystemCode?: number;
    vatCode?: number;
    csv?: string;
    rows?: Record<string, string>[];
  },
) {
  if (!input.name?.trim()) throw new HttpError(400, 'Нужно название магазина');
  if (!CATEGORIES.includes(input.category)) throw new HttpError(400, `category: одно из ${CATEGORIES.join(', ')}`);
  const shop: ShopRow = {
    id: newId('s'),
    name: input.name.trim(),
    category: input.category,
    taxSystemCode: input.taxSystemCode ?? 1,
    vatCode: input.vatCode ?? 1,
    mcpToken: encrypt(input.token?.trim() ?? '', ctx.config.appSecret),
    inviteCode: randomBytes(5).toString('base64url'),
    stockMode: input.stockMode ?? 'auto',
    ownerTelegramId: input.ownerTelegramId ?? null,
    createdAt: nowIso(ctx),
  };
  insert(ctx.db, 'shops', shop);
  logEvent(ctx, 'shop', 'shop.connected', { name: shop.name, category: shop.category, stockMode: shop.stockMode }, { shopId: shop.id });
  const products = input.csv || input.rows ? await importCatalog(ctx, shop.id, input) : [];
  return { shop: publicShop(shop), products, links: shopLinks(ctx, shop) };
}

export function findOrCreateBuyer(
  ctx: Ctx,
  b: { buyerId?: string; telegramId?: number | null; name?: string; contact?: BuyerContact },
): Buyer {
  let buyer = b.buyerId ? buyerById(ctx.db, b.buyerId) : b.telegramId ? buyerByTelegram(ctx.db, b.telegramId) : undefined;
  if (b.buyerId && !buyer) throw new HttpError(404, 'Покупатель не найден');
  if (!buyer) {
    buyer = {
      id: newId('b'),
      telegramId: b.telegramId ?? null,
      name: b.name?.trim() || 'Покупатель',
      contact: cleanContact(b.contact ?? {}),
      createdAt: nowIso(ctx),
    };
    insert(ctx.db, 'buyers', buyer);
  } else if (b.contact && (b.contact.email || b.contact.phone)) {
    buyer = setContact(ctx, buyer.id, b.contact);
  }
  return buyer;
}

export function cleanContact(c: BuyerContact): BuyerContact {
  const out: BuyerContact = {};
  const email = c.email?.trim();
  const phone = c.phone?.replace(/[^\d+]/g, '');
  if (email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Некорректный email');
    out.email = email;
  }
  if (phone) {
    if (!/^\+?\d{10,15}$/.test(phone)) throw new HttpError(400, 'Некорректный телефон');
    out.phone = phone.startsWith('+') ? phone : `+${phone.startsWith('8') ? '7' + phone.slice(1) : phone}`;
  }
  return out;
}

export function setContact(ctx: Ctx, buyerId: string, contact: BuyerContact): Buyer {
  const c = cleanContact(contact);
  if (!c.email && !c.phone) throw new HttpError(400, 'Нужен email или телефон для чека');
  update(ctx.db, 'buyers', buyerId, { contact: c });
  logEvent(ctx, 'buyer', 'buyer.contact', { has: Object.keys(c) }, { buyerId });
  return buyerById(ctx.db, buyerId)!;
}

export function joinShop(
  ctx: Ctx,
  inviteCode: string,
  b: { buyerId?: string; telegramId?: number | null; name?: string; contact?: BuyerContact },
) {
  const shop = shopByInvite(ctx.db, inviteCode);
  if (!shop) throw new HttpError(404, 'Приглашение не найдено');
  const buyer = findOrCreateBuyer(ctx, b);
  const res = ctx.db.run(
    'INSERT OR IGNORE INTO memberships (buyer_id, shop_id, joined_at) VALUES (?, ?, ?)',
    buyer.id,
    shop.id,
    nowIso(ctx),
  );
  if (res.changes) logEvent(ctx, 'buyer', 'buyer.joined', { shop: shop.name, name: buyer.name }, { shopId: shop.id, buyerId: buyer.id });
  return { buyer, shop: publicShop(shop), links: shopLinks(ctx, shop) };
}

export function buyerShops(ctx: Ctx, buyerId: string) {
  return many<ShopRow>(
    ctx.db,
    'SELECT s.* FROM shops s JOIN memberships m ON m.shop_id = s.id WHERE m.buyer_id = ? ORDER BY m.joined_at',
    buyerId,
  ).map((s) => ({ ...publicShop(s), links: shopLinks(ctx, s) }));
}

export function requireMember(ctx: Ctx, buyerId: string, shopId: string) {
  const m = ctx.db.get('SELECT 1 FROM memberships WHERE buyer_id = ? AND shop_id = ?', buyerId, shopId);
  if (!m) throw new HttpError(403, 'Покупатель не подключён к этому магазину');
}

export function dashboard(ctx: Ctx, shopId: string) {
  const shop = shopById(ctx.db, shopId);
  if (!shop) throw new HttpError(404, 'Магазин не найден');
  const now = nowIso(ctx);
  const products = new Map(productsOf(ctx.db, shopId).map((p) => [p.id, p]));
  const mandates = many<MandateRow & { buyerName: string }>(
    ctx.db,
    `SELECT m.*, b.name AS buyer_name FROM mandates m JOIN buyers b ON b.id = m.buyer_id
     WHERE m.shop_id = ? AND m.status IN ('active','paused','proposed') ORDER BY m.next_order_at`,
    shopId,
  );
  const upcoming = many<OrderRow & { buyerName: string }>(
    ctx.db,
    `SELECT o.*, b.name AS buyer_name FROM orders o JOIN buyers b ON b.id = o.buyer_id
     WHERE o.shop_id = ? AND o.status IN ('scheduled','reminded','confirmed','stock_confirmed','invoiced','paid','delivering')
     ORDER BY o.scheduled_for`,
    shopId,
  );

  // Forecast: open orders + projected mandate cycles within 30 days.
  const lines: { productId: string; title: string; qty: number; price: number; at: string }[] = [];
  const line = (productId: string, qty: number, at: string, price?: number) => {
    const p = products.get(productId);
    if (p) lines.push({ productId, title: p.title, qty, price: price ?? p.price, at });
  };
  const openByMandate = new Set<string>();
  for (const o of upcoming) {
    if (o.mandateId) openByMandate.add(o.mandateId);
    if (['paid', 'delivering'].includes(o.status)) continue;
    for (const i of o.items) line(i.productId, i.qty, o.scheduledFor, i.price);
  }
  const horizon = addDays(now, 30);
  for (const m of mandates) {
    if (m.status !== 'active' || !m.nextOrderAt || !m.intervalDays) continue;
    let at = openByMandate.has(m.id) ? addDays(m.nextOrderAt, m.intervalDays) : m.nextOrderAt;
    for (; at <= horizon; at = addDays(at, m.intervalDays)) for (const i of m.items) line(i.productId, i.qty, at);
  }
  const forecast = ctx.ports.core.forecastDemand({ lines, from: now, days: 30 });

  const lost = ctx.db.get<{ n: number; sum: number }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS sum FROM orders
     WHERE shop_id = ? AND status = 'cancelled' AND note = 'stock_timeout'`,
    shopId,
  )!;
  const paid30 = ctx.db.get<{ sum: number }>(
    `SELECT COALESCE(SUM(total),0) AS sum FROM purchases WHERE shop_id = ? AND source = 'mandate' AND paid_at >= ?`,
    shopId,
    addDays(now, -30),
  )!;
  const buyers = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM memberships WHERE shop_id = ?', shopId)!;

  return {
    shop: { ...publicShop(shop), links: shopLinks(ctx, shop) },
    totals: {
      buyers: buyers.n,
      activeMandates: mandates.filter((m) => m.status === 'active').length,
      forecastRevenue30d: forecast.revenue,
      mandateRevenueLast30d: paid30.sum,
    },
    regularBuyers: mandates.map((m) => ({
      mandateId: m.id,
      buyerId: m.buyerId,
      buyerName: m.buyerName,
      status: m.status,
      items: m.items.map((i) => ({ ...i, title: products.get(i.productId)?.title ?? i.productId })),
      intervalDays: m.intervalDays,
      nextOrderAt: m.nextOrderAt,
      budgetPerOrder: m.budgetPerOrder,
    })),
    upcomingOrders: upcoming.map((o) => ({
      id: o.id,
      buyerName: o.buyerName,
      status: o.status,
      scheduledFor: o.scheduledFor,
      total: o.total,
      items: o.items.map((i) => ({ ...i, title: products.get(i.productId)?.title ?? i.productId })),
      stockDeadline: o.stockDeadline,
    })),
    forecast,
    // Upsell for shops without inventory sync (concept 2.4 §14)
    lostByStockTimeout: { orders: lost.n, revenue: lost.sum },
  };
}
