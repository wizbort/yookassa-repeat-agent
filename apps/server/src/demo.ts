// Public read-only endpoints for the jury page (/demo) + clock control behind DEMO_MODE=1.
import type { FastifyInstance } from 'fastify';
import { logEvent, type Ctx } from './ctx.ts';
import { many, type ShopRow } from './db/repo.ts';
import { pollPayments } from './flow.ts';
import { tick } from './scheduler.ts';
import { readSeedOutput, seedDemo } from './seed.ts';
import { dashboard, HttpError } from './shops.ts';
import { stubPay, stubPayInvoice } from './stubs/yookassa.ts';
import { DAY } from './util.ts';

const TABLES = ['events', 'payments_log', 'orders', 'estimates', 'mandates', 'purchases', 'payment_methods', 'memberships', 'buyers', 'products', 'shops'];

export function metrics(ctx: Ctx) {
  const n = (sql: string) => ctx.db.get<{ n: number }>(sql)!.n;
  const ev = (type: string) => n(`SELECT COUNT(*) AS n FROM events WHERE type = '${type}'`);
  return {
    // Baymard Institute checkout benchmark: an average checkout has ~5 steps and ~11 form fields.
    before: { steps: 5, fields: 11, label: 'Повторный заказ на сайте: найти товар → корзина → адрес → оплата → подтверждение', source: 'Baymard Institute, checkout usability benchmark' },
    after: { steps: 1, fields: 0, taps: 1, label: 'Одно «Подтверждаю» в напоминании; списание по сохранённому способу оплаты с чеком' },
    live: {
      shops: n('SELECT COUNT(*) AS n FROM shops'),
      buyers: n('SELECT COUNT(*) AS n FROM buyers'),
      activeMandates: n(`SELECT COUNT(*) AS n FROM mandates WHERE status = 'active'`),
      offers: ev('mandate.offered'),
      reminders: n(`SELECT COUNT(*) AS n FROM events WHERE type = 'order.status' AND json_extract(payload, '$.to') = 'reminded' AND json_extract(payload, '$.event') = 'remind'`),
      answers: ev('order.answer'),
      chargesBySavedMethod: n(`SELECT COUNT(*) AS n FROM events WHERE type = 'charge.decided' AND json_extract(payload, '$.kind') = 'charge_saved_method'`),
      invoices: n(`SELECT COUNT(*) AS n FROM payments_log WHERE kind = 'invoice'`),
      failedCharges: ev('charge.failed'),
      refunds: n(`SELECT COUNT(*) AS n FROM payments_log WHERE kind = 'refund'`),
      skippedBySilence: n(`SELECT COUNT(*) AS n FROM orders WHERE status = 'skipped' AND note = 'silence'`),
      paidViaMandates: n(`SELECT COALESCE(SUM(total),0) AS n FROM purchases WHERE source = 'mandate'`),
    },
  };
}

export function registerDemoRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get<{ Querystring: { limit?: string; shopId?: string; buyerId?: string; since?: string; types?: string } }>('/api/demo/timeline', async (req) => {
    const q = req.query;
    const where: string[] = [];
    const args: string[] = [];
    if (q.shopId) where.push('e.shop_id = ?'), args.push(q.shopId);
    if (q.buyerId) where.push('e.buyer_id = ?'), args.push(q.buyerId);
    if (q.since) where.push('e.at > ?'), args.push(q.since);
    if (q.types) {
      const types = q.types.split(',').filter(Boolean);
      where.push(`e.type IN (${types.map(() => '?').join(',')})`), args.push(...types);
    }
    const limit = Math.min(500, Math.max(1, Number(q.limit) || 100));
    const events = many<Record<string, unknown>>(
      ctx.db,
      `SELECT e.*, s.name AS shop_name, b.name AS buyer_name FROM events e
       LEFT JOIN shops s ON s.id = e.shop_id LEFT JOIN buyers b ON b.id = e.buyer_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY e.at DESC, e.rowid DESC LIMIT ${limit}`,
      ...args,
    );
    return { now: ctx.clock.now().toISOString(), events };
  });

  app.get('/api/demo/shops', async () => ({
    shops: many<ShopRow>(ctx.db, 'SELECT * FROM shops ORDER BY created_at').map((s) => dashboard(ctx, s.id)),
  }));
  app.get<{ Params: { id: string } }>('/api/demo/shops/:id/dashboard', async (req) => dashboard(ctx, req.params.id));
  app.get('/api/demo/metrics', async () => metrics(ctx));
  app.get('/api/demo/state', async () => ({
    now: ctx.clock.now().toISOString(),
    offsetDays: 'offsetMs' in ctx.clock ? Number(ctx.clock.offsetMs) / DAY : 0,
    demoMode: ctx.config.demoMode,
    ports: ctx.ports.sources,
    buyers: many(ctx.db, 'SELECT id, name, contact FROM buyers ORDER BY created_at'),
    shops: many(ctx.db, 'SELECT id, name, category, invite_code, stock_mode FROM shops ORDER BY created_at'),
  }));

  const demoOnly = () => {
    if (!ctx.config.demoMode) throw new HttpError(403, 'Только в DEMO_MODE=1');
  };

  /** Fast-forward: moves the clock in 6-hour steps and runs the scheduler at each step. */
  app.post<{ Body: { days?: number; hours?: number } }>('/api/demo/simulate', async (req) => {
    demoOnly();
    const clock = ctx.clock as { advance?: (ms: number) => void };
    if (!clock.advance) throw new HttpError(400, 'Часы не управляемые');
    const total = (Number(req.body?.days) || 0) * DAY + (Number(req.body?.hours) || 0) * 3_600_000;
    if (total <= 0 || total > 90 * DAY) throw new HttpError(400, 'days/hours: от 1 часа до 90 дней');
    const step = 6 * 3_600_000;
    logEvent(ctx, 'system', 'demo.simulate', { hours: total / 3_600_000 });
    for (let done = 0; done < total; done += step) {
      clock.advance(Math.min(step, total - done));
      await tick(ctx);
    }
    return { now: ctx.clock.now().toISOString(), metrics: metrics(ctx).live };
  });
  app.post('/api/demo/tick', async () => {
    demoOnly();
    await tick(ctx);
    return { now: ctx.clock.now().toISOString() };
  });
  app.post('/api/demo/reset', async () => {
    demoOnly();
    ctx.db.tx(() => TABLES.forEach((t) => ctx.db.run(`DELETE FROM ${t}`)));
    await seedDemo(ctx, readSeedOutput(ctx.config.seedOutputPath));
    await tick(ctx);
    return { ok: true };
  });

  // Offline hosted-payment page for the YooKassa stub: "pays" and returns to the web app.
  app.get<{ Params: { id: string } }>('/api/demo/stub-pay/:id', async (req, reply) => {
    const ok = req.params.id.startsWith('inv_') ? stubPayInvoice(req.params.id) : stubPay(req.params.id);
    if (!ok) throw new HttpError(404, 'Платёж не найден или уже оплачен');
    await pollPayments(ctx);
    return reply.redirect(`${ctx.config.publicUrl}/?paid=${encodeURIComponent(req.params.id)}`);
  });
}
