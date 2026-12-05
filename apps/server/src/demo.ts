// Public read-only endpoints for the jury page (/demo): demo shops only, contacts masked,
// no tokens or payment method ids. Clock control behind DEMO_MODE=1, rate-limited.
import type { FastifyInstance } from 'fastify';
import { buyerToken } from './auth.ts';
import { logEvent, type Ctx } from './ctx.ts';
import { many, one, type EventRow, type OrderRow, type ShopRow } from './db/repo.ts';
import { HttpError } from './errors.ts';
import { pollPayments } from './money.ts';
import { tick } from './scheduler.ts';
import { connectSecondShop, readSeedOutput, seedDemo } from './seed.ts';
import { dashboard } from './shops.ts';
import { stubPay, stubPayInvoice } from './stubs/yookassa.ts';
import { DAY } from './util.ts';

const TABLES = ['events', 'payments', 'orders', 'estimates', 'mandates', 'purchases', 'memberships', 'buyers', 'products', 'shops'];
const DEMO_SHOPS = `(SELECT id FROM shops WHERE is_demo = 1)`;

/** DoD step (ARCHITECTURE.md «Definition of done») for each event type. */
const STEP: Record<string, number> = {
  'shop.connected': 1,
  'catalog.cleaned': 1,
  'buyer.joined': 2,
  'storefront.checkout': 2,
  'mandate.offered': 2,
  'mandate.accepted': 2,
  'demo.seeded': 2,
  'order.planned': 3,
  'order.reminded': 3,
  'consumption.updated': 3,
  'reply.parsed': 3,
  'order.silence': 3,
  'order.confirmed': 4,
  'stock.auto_confirmed': 4,
  'stock.requested': 4,
  'stock.confirmed': 4,
  'charge.started': 4,
  'payment.succeeded': 4,
  'receipt.registered': 4,
  'mandate.planned': 4,
  'invoice.created': 5,
  'order.substituted': 5,
  'charge.failed': 5,
  'charge.retry': 5,
  'refund.created': 5,
  'stock.timeout': 5,
  'mandate.cancel': 5,
  'order.cancelled': 5,
};
const TOOL_TITLE: Record<string, string> = {
  create_payment: 'MCP ЮKassa: создать платёж',
  get_payment: 'MCP ЮKassa: статус платежа',
  get_payments: 'MCP ЮKassa: список платежей',
  create_invoice: 'MCP ЮKassa: счёт со ссылкой на оплату',
  get_invoice: 'MCP ЮKassa: статус счёта',
  create_refund: 'MCP ЮKassa: возврат',
  get_receipts: 'MCP ЮKassa: чек 54-ФЗ',
};
const TOOL_STEP: Record<string, number> = { create_invoice: 5, create_refund: 5 };

type Ev = EventRow & { shopName: string | null };

export function timeline(ctx: Ctx, limit = 200) {
  const rows = many<Ev>(
    ctx.db,
    `SELECT e.*, s.name AS shop_name FROM events e LEFT JOIN shops s ON s.id = e.shop_id
     WHERE (e.shop_id IS NULL OR e.shop_id IN ${DEMO_SHOPS}) AND e.type NOT LIKE 'message.%' AND e.type NOT LIKE 'core.%'
       AND (json_extract(e.payload, '$.title') IS NOT NULL OR e.type = 'mcp.call')
       AND NOT (e.type = 'mcp.call' AND json_extract(e.payload, '$.tool') IN ('get_payments','get_refunds'))
       -- polls are shown once they have news
       AND NOT (e.type = 'mcp.call' AND json_extract(e.payload, '$.tool') LIKE 'get_%' AND json_extract(e.payload, '$.status') NOT IN ('succeeded','canceled','error'))
     ORDER BY e.rowid DESC LIMIT ?`,
    limit,
  ).reverse();
  let step = 1;
  const byOrder = new Map<string, number>();
  const events = rows.map((e) => {
    const p = e.payload as Record<string, any>;
    if (e.type === 'mcp.call') {
      step = TOOL_STEP[p.tool] ?? (e.orderId && byOrder.get(e.orderId)) ?? Math.max(step, 2);
      return {
        id: e.id,
        at: e.at,
        actor: e.actor,
        step,
        title: TOOL_TITLE[p.tool] ?? p.tool,
        detail: e.shopName ?? undefined,
        real: !!p.real,
        mcp: { tool: p.tool, args: p.args, status: p.status, receiptStatus: p.receiptStatus ?? undefined, id: p.id ? String(p.id).slice(0, 13) + '…' : undefined },
      };
    }
    step = e.type === 'shop.connected' && p.second ? 6 : (STEP[e.type] ?? step);
    if (e.orderId) byOrder.set(e.orderId, step);
    const sim = e.orderId && one<OrderRow>(ctx.db, 'SELECT payment_id FROM orders WHERE id = ?', e.orderId)?.paymentId?.startsWith('sim-');
    return { id: e.id, at: e.at, actor: e.actor, step, title: String(p.title), detail: e.shopName ?? undefined, real: !(e.type.startsWith('demo.') || sim) };
  });
  return { now: ctx.clock.now().toISOString(), events };
}

export function metrics(ctx: Ctx) {
  const n = (sql: string) => ctx.db.get<{ n: number }>(sql)!.n;
  const mcp = (where = '') => n(`SELECT COUNT(*) AS n FROM events WHERE type = 'mcp.call' AND shop_id IN ${DEMO_SHOPS} ${where}`);
  return {
    // Baymard Institute checkout benchmark: the average checkout has ~5 steps and ~11 form fields.
    before: { steps: 5, fields: 11, source: 'Baymard Institute: средний чекаут — 5 шагов и 11 полей формы' },
    after: { steps: 1, fields: 0, taps: 1 },
    mcpCalls: mcp(),
    realMcpCalls: mcp(`AND json_extract(payload, '$.real') = 1`),
    payments: mcp(`AND json_extract(payload, '$.tool') = 'create_payment'`),
    receipts: mcp(`AND json_extract(payload, '$.tool') = 'get_receipts' AND json_extract(payload, '$.receiptStatus') = 'succeeded'`),
    shops: n(`SELECT COUNT(*) AS n FROM shops WHERE is_demo = 1`),
    activeMandates: n(`SELECT COUNT(*) AS n FROM mandates WHERE status = 'active' AND shop_id IN ${DEMO_SHOPS}`),
    reminders: n(`SELECT COUNT(*) AS n FROM events WHERE type = 'order.reminded' AND shop_id IN ${DEMO_SHOPS}`),
    chargedViaMandates: n(`SELECT COALESCE(SUM(total),0) AS n FROM purchases WHERE source = 'mandate' AND shop_id IN ${DEMO_SHOPS}`),
  };
}

const mask = (s: string) => s.replace(/^(.)(.*)(@.*)$/, (_, a, b, c) => a + '*'.repeat(Math.min(5, b.length)) + c).replace(/^(\d{4})\d+(\d{2})$/, '$1*****$2');

export function registerDemoRoutes(app: FastifyInstance, ctx: Ctx) {
  const demoShop = (invite = 'hvost') => {
    const s = one<ShopRow>(ctx.db, 'SELECT * FROM shops WHERE invite_code = ? AND is_demo = 1', invite);
    if (!s) throw new HttpError(404, 'Демо-магазин не найден');
    return s;
  };
  app.get('/api/demo/timeline', async () => timeline(ctx));
  app.get('/api/demo/metrics', async () => metrics(ctx));
  app.get<{ Querystring: { shop?: string } }>('/api/demo/dashboard', async (req) => dashboard(ctx, demoShop(req.query.shop === 'rodnik' ? 'rodnik' : 'hvost').id));
  app.get('/api/demo/shops', async () => many<ShopRow>(ctx.db, 'SELECT * FROM shops WHERE is_demo = 1 ORDER BY created_at').map((s) => dashboard(ctx, s.id)));
  /** Links that open the web app as a demo buyer (no Telegram needed). Demo shops only. */
  app.get('/api/demo/buyers', async () => {
    if (!ctx.config.demoMode) throw new HttpError(403, 'Только в DEMO_MODE=1');
    return many<{ id: string; name: string; contact: { email?: string; phone?: string }; inviteCode: string; shopName: string }>(
      ctx.db,
      `SELECT b.id, b.name, b.contact, s.invite_code, s.name AS shop_name FROM buyers b JOIN memberships m ON m.buyer_id = b.id JOIN shops s ON s.id = m.shop_id WHERE s.is_demo = 1 ORDER BY s.created_at, b.created_at`,
    ).map((b) => ({
      name: b.name,
      shop: b.shopName,
      contact: mask(b.contact.email ?? b.contact.phone ?? ''),
      link: `${ctx.config.publicUrl}/s/${b.inviteCode}?t=${buyerToken(b.id, ctx.config.appSecret, new Date(), 2)}`,
    }));
  });

  let last = 0;
  const guard = () => {
    if (!ctx.config.demoMode) throw new HttpError(403, 'Только в DEMO_MODE=1');
    const wait = last + ctx.config.simulateCooldownMs - Date.now();
    if (wait > 0) throw Object.assign(new HttpError(429, `Подождите ${Math.ceil(wait / 1000)} с`), { retryAfter: Math.ceil(wait / 1000) });
    last = Date.now();
  };

  /** advance: moves the virtual clock in 6-hour steps and runs the scheduler at each step; never rewrites data. */
  app.post<{ Body: { action?: string; days?: number; hours?: number } }>('/api/demo/simulate', async (req, reply) => {
    try {
      guard();
    } catch (e) {
      if ((e as { retryAfter?: number }).retryAfter) reply.header('retry-after', String((e as { retryAfter: number }).retryAfter));
      throw e;
    }
    const b = req.body ?? {};
    const out = readSeedOutput(ctx.config.seedOutputPath);
    if (b.action === 'reset') {
      ctx.db.tx(() => TABLES.forEach((t) => ctx.db.run(`DELETE FROM ${t}`)));
      await seedDemo(ctx, out);
      await tick(ctx);
    } else if (b.action === 'connect_second_shop') {
      await connectSecondShop(ctx, out);
      await tick(ctx);
    } else {
      const clock = ctx.clock as { advance?: (ms: number) => void };
      if (!clock.advance) throw new HttpError(400, 'Часы не управляемые');
      const total = (Number(b.days) || 0) * DAY + (Number(b.hours) || 0) * 3_600_000;
      if (total <= 0 || total > 60 * DAY) throw new HttpError(400, 'Сдвиг: от 1 часа до 60 дней');
      logEvent(ctx, 'system', 'demo.simulate', `Демо: время перемотано на ${Math.round((total / DAY) * 10) / 10} дн.`, {});
      for (let done = 0; done < total; done += 6 * 3_600_000) {
        clock.advance(Math.min(6 * 3_600_000, total - done));
        await tick(ctx);
      }
    }
    return timeline(ctx);
  });

  // Offline hosted payment page of the YooKassa stub: "pays" and returns to the web app.
  app.get<{ Params: { id: string } }>('/api/demo/stub-pay/:id', async (req, reply) => {
    const id = req.params.id;
    if (!(id.startsWith('sim-inv-') ? stubPayInvoice(id) : stubPay(id))) throw new HttpError(404, 'Платёж не найден или уже оплачен');
    await pollPayments(ctx);
    const o = one<OrderRow>(ctx.db, 'SELECT * FROM orders WHERE payment_id = ? OR invoice_id = ?', id, id);
    const back = o?.returnUrl ?? `${ctx.config.publicUrl}/`;
    return reply.redirect(`${back}${back.includes('?') ? '&' : '?'}paid=${encodeURIComponent(o?.id ?? id)}`);
  });
}
