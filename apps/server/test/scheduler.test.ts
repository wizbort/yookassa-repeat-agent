import { describe, expect, it } from 'vitest';
import { handleAction, handleText } from '../src/actions.ts';
import { many, productById } from '../src/db/repo.ts';
import { mandateAction, orderAction } from '../src/flow.ts';
import { charge } from '../src/money.ts';
import { tick } from '../src/scheduler.ts';
import { matchProduct } from '../src/seed.ts';
import { dashboard } from '../src/shops.ts';
import { createStubYooKassa, stubPay, stubPayInvoice } from '../src/stubs/yookassa.ts';
import { DAY, HOUR, buyerId, lastOrder, mandateOf, orderOf, seeded } from './helpers.ts';

/** Advance in 6-hour steps with a tick at each, like /api/demo/simulate. */
async function advance(t: Awaited<ReturnType<typeof seeded>>, ms: number) {
  for (let done = 0; done < ms; done += 6 * HOUR) {
    t.clock.advance(Math.min(6 * HOUR, ms - done));
    await tick(t.ctx);
  }
}

describe('scheduler with a fake clock', () => {
  it('offer → accept → reminder 3 days before → «Раньше» recalculates → «Подтверждаю» charges the saved method with a receipt', async () => {
    const t = await seeded();
    const { ctx, sent } = t;
    const m = mandateOf(ctx, 'Михаил');
    expect(m).toMatchObject({ status: 'proposed', intervalDays: 22 });
    expect(m.explanation).toMatch(/Создать поручение\?/);

    await mandateAction(ctx, m.id, 'accept');
    await tick(ctx);
    expect(lastOrder(ctx, 'Михаил').status).toBe('scheduled');
    await advance(t, Date.parse(lastOrder(ctx, 'Михаил').scheduledFor) - ctx.clock.now().getTime() - 3 * DAY + HOUR);
    let o = lastOrder(ctx, 'Михаил');
    expect(o.status).toBe('reminded');
    expect(sent.at(-1)!.text).toMatch(/Как запасы\?/);

    await orderAction(ctx, o.id, 'earlier');
    expect(mandateOf(ctx, 'Михаил').intervalDays).toBeLessThan(22);
    expect(orderOf(ctx, o.id)).toMatchObject({ status: 'reminded' });
    expect(orderOf(ctx, o.id).scheduledFor < o.scheduledFor).toBe(true);
    expect(sent.at(-1)!.text).toMatch(/Пересчитали расход/);

    o = await orderAction(ctx, o.id, 'confirm');
    expect(o).toMatchObject({ status: 'delivering', receiptStatus: 'pending' });
    expect(o.chargeRef).toBe(`R-${o.id}-1`);
    expect(many<{ source: string }>(ctx.db, `SELECT source FROM purchases WHERE buyer_id = ? ORDER BY paid_at DESC`, buyerId(ctx, 'Михаил'))[0].source).toBe('mandate');

    await advance(t, 12 * HOUR); // receipt is pending first, registered on a later poll
    expect(orderOf(ctx, o.id).receiptStatus).toBe('succeeded');
    expect(lastOrder(ctx, 'Михаил')).toMatchObject({ status: 'scheduled', mandateId: m.id }); // next cycle planned
  });

  it('declined card: automatic retry once, then «Повторить / Другая карта»; a new card pays and replaces the old one', async () => {
    const t = await seeded();
    const { ctx, sent } = t;
    await advance(t, 1.5 * DAY);
    const o = lastOrder(ctx, 'Мария');
    expect(o.status).toBe('reminded');

    await handleText(ctx, buyerId(ctx, 'Мария'), 'да, везите');
    expect(orderOf(ctx, o.id)).toMatchObject({ status: 'failed', chargeAttempts: 1, failReason: 'недостаточно средств' });
    expect(sent.at(-1)!.text).not.toMatch(/Не получилось/); // the first failure is retried silently

    await advance(t, HOUR + 1000);
    expect(orderOf(ctx, o.id)).toMatchObject({ status: 'failed', chargeAttempts: 2, nextAttemptAt: null });
    const toMaria = sent.filter((x) => x.to === 'Мария').at(-1)!;
    expect(toMaria.text).toMatch(/недостаточно средств/);
    expect(JSON.stringify(toMaria.buttons)).toMatch(/new_card/);
    expect(sent.at(-1)).toMatchObject({ to: 'Хвост и Миска' }); // the shop is told too (shop bot)

    const linked = await orderAction(ctx, o.id, 'new_card');
    expect(linked.status).toBe('invoiced');
    stubPay(linked.paymentId!);
    await tick(ctx);
    expect(orderOf(ctx, o.id).status).toBe('delivering');
    expect(mandateOf(ctx, 'Мария').paymentMethodId).not.toBe('pm_fail_maria');
  });

  it('out of stock → AI substitute with a recalculated date; new item over budget → invoice link', async () => {
    const t = await seeded();
    const { ctx, sent } = t;
    await advance(t, 2.5 * DAY);
    const o = lastOrder(ctx, 'Ирина');
    expect(o.status).toBe('reminded');
    expect(productById(ctx.db, o.items[0].productId)!.sku).toBe('DOG-15');
    const reminder = sent.filter((s) => s.to === 'Ирина').at(-1)!.text;
    expect(reminder).toMatch(/Нет «Корм для собак средних пород, 12 кг», есть «.*15 кг»/);
    expect(reminder).toMatch(/следующий заказ около/);
    expect(reminder).toMatch(/выше бюджета/);

    const inv = await orderAction(ctx, o.id, 'confirm');
    expect(inv).toMatchObject({ status: 'invoiced', paymentId: null });
    stubPayInvoice(inv.invoiceId!);
    await tick(ctx);
    expect(orderOf(ctx, o.id).status).toBe('delivering');
    expect(productById(ctx.db, mandateOf(ctx, 'Ирина').items[0].productId)!.sku).toBe('DOG-15');
  });

  it('manual stock: the shop gets buttons; no answer by the deadline → cancel without charge, counted as lost revenue', async () => {
    const t = await seeded(true);
    const { ctx, sent } = t;
    await advance(t, 1.5 * DAY);
    const o = lastOrder(ctx, 'Ольга');
    await orderAction(ctx, o.id, 'confirm');
    expect(orderOf(ctx, o.id).stockDeadlineAt).toBeTruthy();
    expect(sent.at(-1)).toMatchObject({ to: 'Родник 19' });

    await advance(t, 13 * HOUR);
    expect(orderOf(ctx, o.id)).toMatchObject({ status: 'cancelled', paymentId: null, note: 'stock_timeout' });
    expect(dashboard(ctx, o.shopId).lostByStockTimeout.orders).toBe(1);
  });

  it('manual stock confirmed by the shop owner → charge', async () => {
    const t = await seeded(true);
    const { ctx } = t;
    await advance(t, 1.5 * DAY);
    const o = lastOrder(ctx, 'Ольга');
    await orderAction(ctx, o.id, 'confirm');
    await expect(handleAction(ctx, `s:${o.id}:ok`, { shopOwnerTelegramId: 999 })).rejects.toThrow(); // not the owner
    await handleAction(ctx, `s:${o.id}:ok`, { shopId: o.shopId });
    expect(orderOf(ctx, o.id).status).toBe('delivering');
  });

  it('silence: no charge, the reminder repeats once; the second silence skips the cycle', async () => {
    const t = await seeded();
    const { ctx } = t;
    await advance(t, 1.5 * DAY);
    const o = lastOrder(ctx, 'Мария');
    expect(o.status).toBe('reminded');

    await advance(t, 1.5 * DAY); // answer deadline: a day before delivery
    expect(orderOf(ctx, o.id)).toMatchObject({ status: 'reminded', missedReminders: 1, paymentId: null });
    await advance(t, 1.5 * DAY);
    expect(orderOf(ctx, o.id)).toMatchObject({ status: 'skipped', note: 'silence', paymentId: null });
    expect(ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM payments WHERE order_id = ?`, o.id)!.n).toBe(0);
  });

  it('a claimed charge is never sent twice; a lost create_payment is reconciled by chargeRef', async () => {
    const t = await seeded();
    const { ctx } = t;
    await advance(t, 1.5 * DAY);
    let o = lastOrder(ctx, 'Мария');
    ctx.db.run(`UPDATE mandates SET payment_method_id = 'pm_ok' WHERE id = ?`, o.mandateId!);
    const real = createStubYooKassa();
    let calls = 0;
    ctx.ports.yookassa = () => ({ ...real, createPayment: async () => (calls++, Promise.reject(new Error('socket hang up'))) }) as typeof real;
    await orderAction(ctx, o.id, 'confirm');
    o = orderOf(ctx, o.id);
    expect(o).toMatchObject({ status: 'charging', paymentId: null });
    await charge(ctx, o); // a second attempt while one is in flight does nothing
    expect(calls).toBe(1);

    t.clock.advance(10 * 60_000);
    await tick(ctx); // nothing found by chargeRef after 5 min → failed, retry later
    expect(orderOf(ctx, o.id)).toMatchObject({ status: 'failed', failReason: 'платёж не дошёл до ЮKassa' });
  });

  it('partial refund after a short delivery; cancelling a mandate cancels unpaid orders', async () => {
    const t = await seeded();
    const { ctx } = t;
    await advance(t, 2.5 * DAY);
    const o = lastOrder(ctx, 'Ирина');
    const paidInv = await orderAction(ctx, o.id, 'confirm');
    stubPayInvoice(paidInv.invoiceId!);
    await tick(ctx);
    const r = await orderAction(ctx, o.id, 'refund', 'buyer', { amount: 50000 });
    expect(r).toMatchObject({ status: 'refunded', receiptStatus: 'pending' });
    expect(ctx.db.get<{ amount: number }>(`SELECT amount FROM payments WHERE kind = 'refund'`)!.amount).toBe(50000);

    const maria = mandateOf(ctx, 'Мария');
    await mandateAction(ctx, maria.id, 'cancel');
    expect(lastOrder(ctx, 'Мария').status).toBe('cancelled');
    await tick(ctx);
    expect(lastOrder(ctx, 'Мария').status).toBe('cancelled');
  });

  it('seed titles with different spellings match the catalog', async () => {
    const { ctx } = await seeded(true);
    const all = many<import('../src/db/repo.ts').ProductRow>(ctx.db, 'SELECT * FROM products');
    const sku = (title: string) => matchProduct(title, all)?.sku;
    expect(sku('RC Urinary 2кг')).toBe('RC-URI-2');
    expect(sku('Роял Канин Уринари 2 кг')).toBe('RC-URI-2');
    expect(sku('Про План Медиум Эдалт 3 кг')).toBe('PP-MED-3');
    expect(sku('Наполнитель комк. 10л')).toBe('LITTER-10');
    expect(sku('Бутыль воды 19 литров')).toBe('W-19');
    expect(sku('Игрушка-мышь')).toBe('TOY-MOUSE');
  });
});
