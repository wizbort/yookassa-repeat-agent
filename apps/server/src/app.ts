import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import QRCode from 'qrcode';
import type { Buyer } from '@regulyar/core';
import { handleAction, handleText } from './actions.ts';
import { buyerFrom, rateLimit, requireShopAdmin, telegramUser, verifyInitData } from './auth.ts';
import { tellBuyer, type Ctx } from './ctx.ts';
import { many, mandateById, one, orderById, productById, productsOf, shopById, type MandateRow, type OrderRow, type ShopRow } from './db/repo.ts';
import { registerDemoRoutes } from './demo.ts';
import { registerTourRoutes, shopMcpCalls } from './tour.ts';
import { demoPastPurchase } from './seed.ts';
import { HttpError } from './errors.ts';
import { mandateAction, orderAction, stockAnswer, type MandateCommand, type OrderAction } from './flow.ts';
import { pollPayment } from './money.ts';
import { checkout, monthToDate } from './orders.ts';
import { buyerShops, createShop, hasContact, dashboard, deleteProduct, demoStep1Text, editProduct, importCatalog, inviteUrl, joinShop, setContact, shopPublic } from './shops.ts';

type Body = Record<string, any>;
type P = { id: string; command: string; code: string };

const need = <T>(v: T | undefined | null, what: string): T => {
  if (v === undefined || v === null) throw new HttpError(404, `${what} не найден`);
  return v;
};

export const withTitles = <T extends { items: { productId: string }[] }>(ctx: Ctx, x: T) => ({
  ...x,
  items: x.items.map((i) => ({ ...i, title: productById(ctx.db, i.productId)?.title ?? 'Товар' })),
});

/** Mandate as the web shows it: basket with prices, how the interval was computed, next order, month spend. */
export function mandateView(ctx: Ctx, m: MandateRow) {
  const shop = shopById(ctx.db, m.shopId)!;
  const est = one<{ basedOn: number; confidence: number }>(ctx.db, 'SELECT based_on, confidence FROM estimates WHERE buyer_id = ? AND shop_id = ? AND product_key = ?', m.buyerId, m.shopId, m.productKey);
  const next = one<OrderRow>(ctx.db, `SELECT * FROM orders WHERE mandate_id = ? AND status IN ('scheduled','reminded','confirmed','stock_confirmed','charging','failed','invoiced') ORDER BY scheduled_for LIMIT 1`, m.id);
  const { paymentMethodId: _pm, ...rest } = m;
  return {
    ...rest,
    paymentMethodId: m.paymentMethodId ? 'saved' : null, // never expose the id itself
    shop: { id: shop.id, name: shop.name },
    items: m.items.map((i) => {
      const p = productById(ctx.db, i.productId);
      return { productId: i.productId, title: p?.title ?? 'Товар', qty: i.qty, price: p?.price ?? 0, packSize: p?.packSize ?? null };
    }),
    estimate: { intervalDays: m.intervalDays, basedOn: est?.basedOn ?? 0, confidence: est?.confidence ?? 0, explanation: m.explanation },
    nextOrder: next ? { id: next.id, total: next.total, status: next.status, scheduledFor: next.scheduledFor, confirmationUrl: next.confirmationUrl } : null,
    monthSpent: monthToDate(ctx, m.id),
  };
}

/** Latest message the agent sent this buyer after `afterRowid` — shown by the web as the result of an action. */
const lastMessage = (ctx: Ctx, buyerId: string, afterRowid: number) =>
  ctx.db.get<{ text: string }>(`SELECT json_extract(payload, '$.text') AS text FROM events WHERE buyer_id = ? AND type = 'message.buyer' AND rowid > ? ORDER BY rowid DESC LIMIT 1`, buyerId, afterRowid)?.text;
const maxRowid = (ctx: Ctx) => ctx.db.get<{ r: number }>('SELECT COALESCE(MAX(rowid), 0) AS r FROM events')!.r;

function ownOrder(ctx: Ctx, req: FastifyRequest, id: string) {
  const buyer = buyerFrom(ctx, req)!;
  const o = orderById(ctx.db, id);
  if (!o || o.buyerId !== buyer.id) throw new HttpError(404, 'Заказ не найден');
  return { buyer, o };
}

export function buildApp(ctx: Ctx): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 5 * 1024 * 1024, trustProxy: true });

  // The web app may be served from another origin (Vite dev server, static hosting).
  app.addHook('onRequest', async (req, reply) => {
    reply.header('access-control-allow-origin', '*');
    reply.header('access-control-allow-headers', 'content-type, authorization, x-telegram-init-data');
    reply.header('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    // Auth is a Bearer header, never a cookie, so the open CORS policy exposes nothing cross-site.
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    if (req.method === 'OPTIONS') return reply.code(204).send();
  });
  app.setErrorHandler((err: Error & { status?: number; statusCode?: number }, _req, reply) => {
    const status = err instanceof HttpError ? err.status : (err.statusCode ?? 500);
    const retryAfter = (err as { retryAfter?: number }).retryAfter;
    if (retryAfter) reply.header('retry-after', String(retryAfter));
    if (status >= 500) console.error(err);
    reply.code(status).send({ error: status >= 500 ? 'Внутренняя ошибка, попробуйте ещё раз' : err.message });
  });

  app.get('/api/health', async () => ({ ok: true, now: ctx.clock.now().toISOString(), demoMode: ctx.config.demoMode, bot: ctx.config.botUsername || null, llm: ctx.ports.ai.enabled }));

  // ---------- shops (cabinet routes need the admin token returned at creation) ----------
  app.post<{ Body: Body }>('/api/shops', async (req) => {
    rateLimit(`shops:${req.ip}`, 20); // each call hits MCP get_payments and the LLM
    const b = req.body ?? {};
    const tg = telegramUser(ctx, req);
    return createShop(ctx, {
      name: String(b.name ?? ''),
      category: b.category,
      token: typeof b.token === 'string' ? b.token : '',
      demoToken: b.demoToken === true,
      stockMode: b.stockMode === 'manual' ? 'manual' : 'auto',
      ownerTelegramId: tg?.id ?? null,
      rows: Array.isArray(b.priceList) ? b.priceList : Array.isArray(b.rows) ? b.rows : undefined,
      csv: typeof b.csv === 'string' ? b.csv : undefined,
    });
  });
  app.get<{ Params: P }>('/api/shops/:id', async (req) => shopPublic(ctx, need(shopById(ctx.db, req.params.id), 'Магазин')));
  app.get<{ Params: P }>('/api/shops/:id/products', async (req) => productsOf(ctx.db, need(shopById(ctx.db, req.params.id), 'Магазин').id));
  app.post<{ Params: P; Body: Body }>('/api/shops/:id/catalog', async (req) => {
    const shop = requireShopAdmin(ctx, req, req.params.id);
    return importCatalog(ctx, shop, { rows: Array.isArray(req.body?.rows) ? req.body.rows : undefined, csv: typeof req.body?.csv === 'string' ? req.body.csv : undefined });
  });
  app.patch<{ Params: P & { pid: string }; Body: Body }>('/api/shops/:id/products/:pid', async (req) =>
    editProduct(ctx, requireShopAdmin(ctx, req, req.params.id).id, req.params.pid, req.body ?? {}),
  );
  app.delete<{ Params: P & { pid: string } }>('/api/shops/:id/products/:pid', async (req) =>
    deleteProduct(ctx, requireShopAdmin(ctx, req, req.params.id).id, req.params.pid),
  );
  app.get<{ Params: P }>('/api/shops/:id/dashboard', async (req) => {
    const id = requireShopAdmin(ctx, req, req.params.id).id;
    return { ...dashboard(ctx, id), mcpCalls: shopMcpCalls(ctx, id) };
  });
  // Always PNG (?format=png accepted); ?download=1 makes the browser save it («Скачать QR»).
  app.get<{ Params: P; Querystring: { target?: string; download?: string; format?: string } }>('/api/shops/:id/qr', async (req, reply) => {
    const s = need(shopById(ctx.db, req.params.id), 'Магазин');
    const png = await QRCode.toBuffer(req.query.target === 'web' ? shopPublic(ctx, s).webUrl : inviteUrl(ctx, s), { width: 1024, margin: 2 });
    reply.header('content-disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="regulyar-qr-${s.inviteCode}.png"`);
    return reply.type('image/png').send(png);
  });
  app.post<{ Params: P; Body: Body }>('/api/orders/:id/stock', async (req) => {
    const o = need(orderById(ctx.db, req.params.id), 'Заказ');
    requireShopAdmin(ctx, req, o.shopId);
    return withTitles(ctx, await stockAnswer(ctx, o.id, req.body?.available !== false));
  });

  // ---------- buyers (identity from initData or the signed link token, never from the body) ----------
  app.get<{ Params: P }>('/api/join/:code', async (req) => shopPublic(ctx, need(one<ShopRow>(ctx.db, 'SELECT * FROM shops WHERE invite_code = ?', req.params.code), 'Приглашение')));
  app.post<{ Params: P; Body: Body }>('/api/join/:code', async (req) => {
    const b = req.body ?? {};
    const tg = telegramUser(ctx, req) ?? (typeof b.telegramInitData === 'string' ? verifyInitData(b.telegramInitData, ctx.config.botToken) : null);
    const r = joinShop(ctx, req.params.code, { buyer: buyerFrom(ctx, req, false), telegramId: tg?.id ?? null, name: b.name ?? tg?.first_name, contact: b.contact ?? { email: b.email, phone: b.phone } });
    const again = demoPastPurchase(ctx, r.buyer.id, r.shop.id);
    const demoNote = again ? `Для демо месяц назад вы уже купили «${again}» — купите его ещё раз, и агент предложит поручение.` : undefined;
    // DEMO_MODE: buyers without Telegram get the same guided step 1 in their web inbox
    if (again) {
      const shop = shopById(ctx.db, r.shop.id)!;
      await tellBuyer(ctx, r.buyer, demoStep1Text(shop, again), [[{ text: 'Открыть витрину', url: r.shop.webUrl }]], { shopId: shop.id });
    }
    return { ...r, demoNote };
  });
  const me = (req: FastifyRequest): Buyer => buyerFrom(ctx, req)!;
  app.get('/api/buyers/me', async (req) => me(req));
  app.post<{ Body: Body }>('/api/buyers/me/contact', async (req) => setContact(ctx, me(req).id, req.body?.contact ?? req.body ?? {}));
  // No contact yet → empty: the web shows its join form (name + email) before the storefront.
  app.get('/api/buyers/me/shops', async (req) => {
    const b = me(req);
    return hasContact(b) ? buyerShops(ctx, b.id) : [];
  });
  app.get('/api/buyers/me/mandates', async (req) =>
    many<MandateRow>(ctx.db, `SELECT * FROM mandates WHERE buyer_id = ? AND status != 'cancelled' ORDER BY created_at DESC`, me(req).id).map((m) => mandateView(ctx, m)),
  );
  app.get('/api/buyers/me/orders', async (req) =>
    many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE buyer_id = ? ORDER BY scheduled_for DESC LIMIT 50`, me(req).id).map((o) => withTitles(ctx, o)),
  );
  // The same messages and buttons the bot sends, for buyers who cannot reach Telegram.
  app.get('/api/buyers/me/inbox', async (req) =>
    many<{ id: string; at: string; payload: { text: string; buttons: unknown[][] }; orderId: string | null; shopId: string | null }>(
      ctx.db,
      `SELECT id, at, payload, order_id, shop_id FROM events WHERE buyer_id = ? AND type = 'message.buyer' ORDER BY rowid DESC LIMIT 50`,
      me(req).id,
    ).map((e) => ({ id: e.id, at: e.at, text: e.payload.text, buttons: e.payload.buttons, orderId: e.orderId, shopId: e.shopId })),
  );
  app.post<{ Body: Body }>('/api/buyers/me/reply', async (req) => {
    const text = String(req.body?.text ?? '').trim();
    if (!text) throw new HttpError(400, 'Пустое сообщение');
    if (text.length > 1000) throw new HttpError(400, 'Слишком длинное сообщение (до 1000 символов)');
    const buyerId = me(req).id;
    rateLimit(`reply:${buyerId}`, 30); // each reply may go to the LLM
    return { message: await handleText(ctx, buyerId, text) };
  });
  // A button from the web inbox: same callback data as in Telegram.
  app.post<{ Body: Body }>('/api/actions', async (req) => {
    const buyer = me(req);
    const before = maxRowid(ctx);
    const ack = await handleAction(ctx, String(req.body?.data ?? ''), { buyerId: buyer.id });
    return { message: lastMessage(ctx, buyer.id, before) ?? ack };
  });

  // ---------- orders & mandates ----------
  app.post<{ Body: Body }>('/api/orders', async (req) => {
    const b = req.body ?? {};
    return checkout(ctx, me(req), { shopId: String(b.shopId ?? ''), items: b.items, returnUrl: b.returnUrl });
  });
  app.get<{ Params: P }>('/api/orders/:id', async (req) => {
    const { o } = ownOrder(ctx, req, req.params.id);
    await pollPayment(ctx, o); // no webhook in the MCP: ask YooKassa now instead of waiting for the next tick
    return withTitles(ctx, orderById(ctx.db, o.id)!);
  });
  app.post<{ Params: P; Body: Body }>('/api/orders/:id/action', async (req) => {
    const { buyer, o } = ownOrder(ctx, req, req.params.id);
    const before = maxRowid(ctx);
    const action = String(req.body?.action ?? '') as OrderAction;
    const num = (v: unknown) => (v === undefined || v === null ? undefined : Number(v));
    const after = await orderAction(ctx, o.id, action, 'buyer', { days: num(req.body?.days), amount: num(req.body?.amount) });
    const m = after.mandateId ? mandateById(ctx.db, after.mandateId) : undefined;
    return { order: withTitles(ctx, after), mandate: m ? mandateView(ctx, m) : undefined, message: lastMessage(ctx, buyer.id, before) ?? 'Готово' };
  });
  app.get<{ Params: P }>('/api/mandates/:id', async (req) => {
    const m = mandateById(ctx.db, req.params.id);
    if (!m || m.buyerId !== me(req).id) throw new HttpError(404, 'Поручение не найдено');
    return mandateView(ctx, m);
  });
  app.post<{ Params: P; Body: Body }>('/api/mandates/:id/:command', async (req) => {
    const m = mandateById(ctx.db, req.params.id);
    if (!m || m.buyerId !== me(req).id) throw new HttpError(404, 'Поручение не найдено');
    const command = req.params.command as MandateCommand;
    if (!['accept', 'pause', 'resume', 'cancel', 'decline', 'edit'].includes(command)) throw new HttpError(404, 'Нет такого действия');
    const b = req.body ?? {};
    return mandateView(ctx, await mandateAction(ctx, m.id, command, { budgetPerOrder: b.budgetPerOrder, budgetPerMonth: b.budgetPerMonth, autoConfirm: b.autoConfirm, items: b.items }));
  });

  registerDemoRoutes(app, ctx);
  registerTourRoutes(app, ctx);
  return app;
}

