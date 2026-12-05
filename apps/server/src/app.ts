import Fastify, { type FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import type { BuyerContact, ShopCategory } from '@regulyar/core';
import { handleAction, handleText } from './actions.ts';
import { publicShop, type Ctx } from './ctx.ts';
import { buyerById, many, mandateById, orderById, productById, productsOf, shopById, type MandateRow, type OrderRow, type ShopRow } from './db/repo.ts';
import { mandateAction, orderAction, stockAnswer, type OrderAction } from './flow.ts';
import { checkout } from './orders.ts';
import { buyerShops, createShop, dashboard, HttpError, importCatalog, joinShop, setContact, shopLinks } from './shops.ts';
import { registerDemoRoutes } from './demo.ts';

type Params = { id: string; action: string; code: string };
type Body = Record<string, any>;

const need = <T>(v: T | undefined | null, what: string): T => {
  if (v === undefined || v === null) throw new HttpError(404, `${what} не найден`);
  return v;
};

export function withTitles<T extends { items: { productId: string }[] }>(ctx: Ctx, x: T) {
  return { ...x, items: x.items.map((i) => ({ ...i, title: productById(ctx.db, i.productId)?.title ?? i.productId })) };
}

export function buildApp(ctx: Ctx): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 5 * 1024 * 1024 });

  // The web app may run on another origin (Vite dev server, static hosting).
  app.addHook('onRequest', async (req, reply) => {
    reply.header('access-control-allow-origin', '*');
    reply.header('access-control-allow-headers', 'content-type');
    reply.header('access-control-allow-methods', 'GET,POST,PUT,OPTIONS');
    if (req.method === 'OPTIONS') return reply.code(204).send();
  });
  app.setErrorHandler((err: Error & { status?: number; statusCode?: number }, _req, reply) => {
    const status = err instanceof HttpError ? err.status : (err.statusCode ?? 500);
    if (status >= 500) console.error(err);
    reply.code(status).send({ error: status >= 500 ? 'Внутренняя ошибка' : err.message });
  });

  app.get('/api/health', async () => ({ ok: true, now: ctx.clock.now().toISOString(), ports: ctx.ports.sources, demoMode: ctx.config.demoMode, bot: ctx.config.botUsername || null }));

  // ---------- shops ----------
  app.post<{ Body: Body }>('/api/shops', async (req) => {
    const b = req.body ?? {};
    return createShop(ctx, {
      name: String(b.name ?? ''),
      category: b.category as ShopCategory,
      token: b.token ? String(b.token) : '',
      stockMode: b.stockMode === 'manual' ? 'manual' : 'auto',
      ownerTelegramId: Number.isInteger(b.ownerTelegramId) ? b.ownerTelegramId : null,
      csv: typeof b.csv === 'string' ? b.csv : undefined,
      rows: Array.isArray(b.rows) ? b.rows : undefined,
    });
  });
  app.get<{ Params: Params }>('/api/shops/:id', async (req) => {
    const s = need(shopById(ctx.db, req.params.id), 'Магазин');
    return { ...publicShop(s), links: shopLinks(ctx, s) };
  });
  app.post<{ Params: Params; Body: Body }>('/api/shops/:id/catalog', async (req) => {
    need(shopById(ctx.db, req.params.id), 'Магазин');
    const b = req.body ?? {};
    return { products: await importCatalog(ctx, req.params.id, { csv: typeof b.csv === 'string' ? b.csv : undefined, rows: Array.isArray(b.rows) ? b.rows : undefined }) };
  });
  app.get<{ Params: Params }>('/api/shops/:id/products', async (req) => {
    need(shopById(ctx.db, req.params.id), 'Магазин');
    return { products: productsOf(ctx.db, req.params.id) };
  });
  app.get<{ Params: Params }>('/api/shops/:id/dashboard', async (req) => dashboard(ctx, req.params.id));
  app.get<{ Params: Params; Querystring: { target?: string } }>('/api/shops/:id/qr', async (req, reply) => {
    const s = need(shopById(ctx.db, req.params.id), 'Магазин');
    const links = shopLinks(ctx, s);
    const png = await QRCode.toBuffer((req.query.target !== 'web' && links.telegram) || links.web, { width: 512, margin: 2 });
    return reply.type('image/png').send(png);
  });

  // ---------- buyers ----------
  app.get<{ Params: Params }>('/api/join/:code', async (req) => {
    const s = need(many<ShopRow>(ctx.db, 'SELECT * FROM shops WHERE invite_code = ?', req.params.code)[0], 'Приглашение');
    return { shop: publicShop(s), links: shopLinks(ctx, s) };
  });
  app.post<{ Params: Params; Body: Body }>('/api/join/:code', async (req) => {
    const b = req.body ?? {};
    const contact: BuyerContact = { email: b.email || b.contact?.email, phone: b.phone || b.contact?.phone };
    return joinShop(ctx, req.params.code, {
      buyerId: b.buyerId || undefined,
      telegramId: Number.isInteger(b.telegramId) ? b.telegramId : null,
      name: b.name,
      contact,
    });
  });
  app.get<{ Params: Params }>('/api/buyers/:id', async (req) => need(buyerById(ctx.db, req.params.id), 'Покупатель'));
  app.put<{ Params: Params; Body: Body }>('/api/buyers/:id/contact', async (req) => {
    need(buyerById(ctx.db, req.params.id), 'Покупатель');
    return setContact(ctx, req.params.id, { email: req.body?.email, phone: req.body?.phone });
  });
  app.get<{ Params: Params }>('/api/buyers/:id/shops', async (req) => {
    need(buyerById(ctx.db, req.params.id), 'Покупатель');
    return { shops: buyerShops(ctx, req.params.id) };
  });
  app.get<{ Params: Params }>('/api/buyers/:id/mandates', async (req) => ({
    mandates: many<MandateRow & { shopName: string }>(
      ctx.db,
      `SELECT m.*, s.name AS shop_name FROM mandates m JOIN shops s ON s.id = m.shop_id WHERE m.buyer_id = ? AND m.status != 'cancelled' ORDER BY m.created_at DESC`,
      req.params.id,
    ).map((m) => withTitles(ctx, m)),
  }));
  app.get<{ Params: Params }>('/api/buyers/:id/orders', async (req) => ({
    orders: many<OrderRow & { shopName: string }>(
      ctx.db,
      `SELECT o.*, s.name AS shop_name FROM orders o JOIN shops s ON s.id = o.shop_id WHERE o.buyer_id = ? ORDER BY o.scheduled_for DESC LIMIT 50`,
      req.params.id,
    ).map((o) => withTitles(ctx, o)),
  }));
  // Same messages the bot sends, for buyers who cannot reach Telegram.
  app.get<{ Params: Params }>('/api/buyers/:id/inbox', async (req) => ({
    messages: many<{ id: string; at: string; payload: { text: string; buttons: unknown[][] }; orderId: string | null; shopId: string | null }>(
      ctx.db,
      `SELECT id, at, payload, order_id, shop_id FROM events WHERE buyer_id = ? AND type = 'message.buyer' ORDER BY at DESC, rowid DESC LIMIT 50`,
      req.params.id,
    ).map((e) => ({ id: e.id, at: e.at, text: e.payload.text, buttons: e.payload.buttons, orderId: e.orderId, shopId: e.shopId })),
  }));
  app.post<{ Params: Params; Body: Body }>('/api/buyers/:id/reply', async (req) => {
    need(buyerById(ctx.db, req.params.id), 'Покупатель');
    const text = String(req.body?.text ?? '').trim();
    if (!text) throw new HttpError(400, 'Пустое сообщение');
    return { reply: await handleText(ctx, req.params.id, text) };
  });
  // Button press from the web inbox: same callback data as in Telegram.
  app.post<{ Body: Body }>('/api/actions', async (req) => {
    const data = String(req.body?.data ?? '');
    const r = await handleAction(ctx, data, { buyerId: req.body?.buyerId || undefined });
    return { reply: r };
  });

  // ---------- orders ----------
  app.post<{ Body: Body }>('/api/orders', async (req) => {
    const b = req.body ?? {};
    return checkout(ctx, { buyerId: String(b.buyerId ?? ''), shopId: String(b.shopId ?? ''), items: b.items, returnUrl: b.returnUrl });
  });
  app.get<{ Params: Params }>('/api/orders/:id', async (req) => withTitles(ctx, need(orderById(ctx.db, req.params.id), 'Заказ')));
  app.post<{ Params: Params; Body: Body }>('/api/orders/:id/action', async (req) => {
    const o = need(orderById(ctx.db, req.params.id), 'Заказ');
    if (req.body?.buyerId && req.body.buyerId !== o.buyerId) throw new HttpError(404, 'Заказ не найден');
    const action = String(req.body?.action ?? '') as OrderAction;
    const amount = req.body?.amount;
    return withTitles(ctx, await orderAction(ctx, o.id, action, 'buyer', { amount: amount === undefined ? undefined : Number(amount) }));
  });
  app.post<{ Params: Params; Body: Body }>('/api/orders/:id/stock', async (req) => withTitles(ctx, await stockAnswer(ctx, req.params.id, !!req.body?.available)));

  // ---------- mandates ----------
  app.get<{ Params: Params }>('/api/mandates/:id', async (req) => withTitles(ctx, need(mandateById(ctx.db, req.params.id), 'Поручение')));
  app.post<{ Params: Params; Body: Body }>('/api/mandates/:id/:action', async (req) => {
    const action = req.params.action;
    if (!['accept', 'pause', 'resume', 'cancel', 'decline', 'edit'].includes(action)) throw new HttpError(404, 'Нет такого действия');
    const b = req.body ?? {};
    return withTitles(
      ctx,
      await mandateAction(ctx, req.params.id, action as 'edit', {
        budgetPerOrder: b.budgetPerOrder,
        budgetPerMonth: b.budgetPerMonth,
        autoConfirm: b.autoConfirm,
        items: Array.isArray(b.items) ? b.items : undefined,
      }),
    );
  });

  registerDemoRoutes(app, ctx);
  return app;
}
