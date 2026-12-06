// DEMO_MODE guided tour on the real UI: the tour cannot type a card on the YooKassa page, so it
// pays a visitor's first storefront order with a REAL create_payment by a test payment method that
// the seed saved in the YooKassa test shop. Falls back to a simulated payment, never fails the tour.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { buyerFrom, requireShopAdmin } from './auth.ts';
import { logEvent, nowIso, shopToken, yk, type Ctx } from './ctx.ts';
import { logPayment, many, orderById, shopById, type OrderRow } from './db/repo.ts';
import { HttpError } from './errors.ts';
import { checkout, receiptFor, settlePaid } from './orders.ts';

const MAX_AMOUNT = 1_000_000; // 10 000 ₽
const PER_MINUTE = 10;
const hits = new Map<string, number[]>();

function rateLimit(ip: string) {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= PER_MINUTE) throw Object.assign(new HttpError(429, 'Слишком часто, подождите минуту'), { retryAfter: 60 });
  recent.push(now);
  hits.set(ip, recent);
}

/** A real saved test method from the seed (pm_… and sim-… are simulated ids). */
const realSavedMethod = (ctx: Ctx) =>
  ctx.db.get<{ pm: string }>(
    `SELECT payment_method_id AS pm FROM memberships WHERE payment_method_id IS NOT NULL AND payment_method_id NOT LIKE 'pm\\_%' ESCAPE '\\' AND payment_method_id NOT LIKE 'sim-%' ORDER BY joined_at LIMIT 1`,
  )?.pm ?? null;

export async function tourPay(ctx: Ctx, o: OrderRow) {
  const shop = shopById(ctx.db, o.shopId)!;
  const refs = { orderId: o.id, buyerId: o.buyerId, shopId: o.shopId };
  const pm = realSavedMethod(ctx);
  const live = ctx.ports.isLive(shopToken(ctx, shop) || null);
  if (pm && live) {
    try {
      const pay = await yk(ctx, shop, refs).createPayment({
        amount: o.total,
        description: `Демо-тур: заказ в «${shop.name}»`.slice(0, 128),
        receipt: receiptFor(ctx, o),
        paymentMethodId: pm,
      });
      logPayment(ctx.db, { id: pay.id, kind: 'initial', buyerId: o.buyerId, shopId: o.shopId, orderId: o.id, amount: o.total, status: pay.status, createdAt: nowIso(ctx) });
      if (pay.status === 'succeeded') {
        logEvent(ctx, 'system', 'demo.tour_pay', `Демо-тур: оплата ${o.total / 100} ₽ тестовой картой через MCP ЮKassa (реальный платёж)`, { real: true }, refs);
        await settlePaid(ctx, orderById(ctx.db, o.id)!, { id: pay.id, paymentMethodId: pm });
        return { mode: 'real' as const, paymentId: pay.id, status: pay.status };
      }
    } catch (e) {
      logEvent(ctx, 'system', 'demo.tour_pay_failed', '', { error: String((e as Error).message ?? e).slice(0, 200) }, refs);
    }
  }
  // simulated: a stub payment and a simulated saved method (pm_… is always routed to the stub)
  const id = `sim-tour-${randomUUID()}`;
  logPayment(ctx.db, { id, kind: 'initial', buyerId: o.buyerId, shopId: o.shopId, orderId: o.id, amount: o.total, status: 'succeeded', createdAt: nowIso(ctx) });
  logEvent(ctx, 'system', 'demo.tour_pay', 'Демо-тур: оплата смоделирована (нет сохранённой тестовой карты или ЮKassa недоступна)', { real: false }, refs);
  await settlePaid(ctx, orderById(ctx.db, o.id)!, { id, paymentMethodId: `pm_tour_${randomUUID()}` });
  return { mode: 'stub' as const, paymentId: id, status: 'succeeded' };
}

/** Last MCP calls of a shop, for the tour's final spotlight. */
export function shopMcpCalls(ctx: Ctx, shopId: string, limit = 20) {
  return many<{ at: string; payload: Record<string, unknown> }>(
    ctx.db,
    `SELECT at, payload FROM events WHERE shop_id = ? AND type = 'mcp.call' ORDER BY rowid DESC LIMIT ?`,
    shopId,
    limit,
  ).map((e) => ({
    at: e.at,
    tool: String(e.payload.tool),
    status: String(e.payload.status),
    amount: typeof e.payload.amount === 'number' ? e.payload.amount : null,
    args: String(e.payload.args ?? ''),
    real: !!e.payload.real,
    receiptStatus: (e.payload.receiptStatus as string | null | undefined) ?? null,
  }));
}

export function registerTourRoutes(app: FastifyInstance, ctx: Ctx) {
  // Two shapes: {orderId} pays an existing storefront order; {shopId, items} (the web tour) checks out
  // through the normal storefront path first. Same /api/demo/tour/pay and /api/demo/tour-pay.
  const handler = async (req: FastifyRequest<{ Body: { orderId?: string; shopId?: string; items?: unknown } }>, reply: FastifyReply) => {
    if (!ctx.config.demoMode) throw new HttpError(403, 'Только в DEMO_MODE=1');
    try {
      rateLimit(req.ip);
    } catch (e) {
      reply.header('retry-after', '60');
      throw e;
    }
    const buyer = buyerFrom(ctx, req)!;
    let orderId = req.body?.orderId ? String(req.body.orderId) : '';
    if (!orderId && req.body?.shopId) {
      const shop = shopById(ctx.db, String(req.body.shopId));
      if (!shop?.isDemo) throw new HttpError(403, 'Только для тестовых магазинов');
      orderId = (await checkout(ctx, buyer, { shopId: shop.id, items: req.body.items })).orderId;
    }
    const o = orderById(ctx.db, orderId);
    if (!o || o.buyerId !== buyer.id) throw new HttpError(404, 'Заказ не найден');
    const shop = shopById(ctx.db, o.shopId)!;
    if (!shop.isDemo) throw new HttpError(403, 'Только для тестовых магазинов');
    if (buyer.telegramId !== null) throw new HttpError(403, 'Только для покупателей из веб-тура');
    if (o.mandateId || o.status !== 'invoiced') throw new HttpError(409, 'Заказ уже оплачен или не ждёт оплаты');
    if (o.total > MAX_AMOUNT) throw new HttpError(400, 'В демо-туре — заказы до 10 000 ₽');
    const r = await tourPay(ctx, o);
    return { ...r, orderId: o.id, order: orderById(ctx.db, o.id) };
  };
  app.post('/api/demo/tour/pay', handler);
  app.post('/api/demo/tour-pay', handler);

  app.get<{ Params: { id: string } }>('/api/shops/:id/mcp', async (req) => ({ calls: shopMcpCalls(ctx, requireShopAdmin(ctx, req, req.params.id).id) }));
}
