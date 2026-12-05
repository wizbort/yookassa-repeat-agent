import { describe, expect, it } from 'vitest';
import { handleAction, handleText } from '../src/actions.ts';
import { many, productById } from '../src/db/repo.ts';
import { mandateAction, orderAction } from '../src/flow.ts';
import { tick } from '../src/scheduler.ts';
import { dashboard } from '../src/shops.ts';
import { stubPay, stubPayInvoice } from '../src/stubs/yookassa.ts';
import { DAY, HOUR, buyerId, lastOrder, mandateOf, ordersOf, seeded } from './helpers.ts';

describe('scheduler with a fake clock', () => {
  it('offer → accept → reminder → «Раньше» recalculates → «Подтверждаю» charges the saved method with a receipt', async () => {
    const { ctx, clock, sent } = await seeded();
    const m = mandateOf(ctx, 'Анна');
    expect(m.status).toBe('proposed');
    expect(m.explanation).toMatch(/25 дн/);

    await mandateAction(ctx, m.id, 'accept');
    await tick(ctx);
    let o = lastOrder(ctx, 'Анна');
    expect(o.status).toBe('reminded'); // first delivery is within 3 days → reminded right away
    expect(sent.at(-1)!.text).toMatch(/Как запасы/);

    const before = mandateOf(ctx, 'Анна').intervalDays!;
    await orderAction(ctx, o.id, 'earlier');
    expect(mandateOf(ctx, 'Анна').intervalDays!).toBeLessThan(before);
    expect(lastOrder(ctx, 'Анна').status).toBe('reminded');
    expect(lastOrder(ctx, 'Анна').scheduledFor < o.scheduledFor).toBe(true);

    o = await orderAction(ctx, o.id, 'confirm');
    expect(o.status).toBe('delivering'); // paid → handed to the shop's delivery
    expect(o.receiptStatus).toBe('pending');
    const p = many<{ source: string }>(ctx.db, `SELECT source FROM purchases WHERE buyer_id = ? ORDER BY paid_at`, buyerId(ctx, 'Анна'));
    expect(p.at(-1)!.source).toBe('mandate');

    clock.advance(HOUR);
    await tick(ctx); // receipt registration is async: pending on the first read
    await tick(ctx);
    expect(ordersOf(ctx, 'Анна').find((x) => x.id === o.id)!.receiptStatus).toBe('succeeded');
    expect(mandateOf(ctx, 'Анна').nextOrderAt! > ctx.clock.now().toISOString()).toBe(true);
    expect(lastOrder(ctx, 'Анна')).toMatchObject({ status: 'scheduled', mandateId: m.id }); // next cycle planned
  });

  it('declined card: retry once, then message with «Повторить / Другая карта»; a new card pays and replaces the old one', async () => {
    const { ctx, clock, sent } = await seeded();
    clock.advance(1.5 * DAY);
    await tick(ctx);
    const o = lastOrder(ctx, 'Мария');
    expect(o.status).toBe('reminded');

    await handleText(ctx, buyerId(ctx, 'Мария'), 'да, подтверждаю');
    expect(lastOrder(ctx, 'Мария')).toMatchObject({ status: 'stock_confirmed', chargeAttempts: 1, failReason: 'недостаточно средств' });

    clock.advance(HOUR + 1000);
    await tick(ctx);
    expect(lastOrder(ctx, 'Мария').status).toBe('failed');
    expect(sent.at(-1)!.text).toMatch(/недостаточно средств/);
    expect(JSON.stringify(sent.at(-1)!.buttons)).toMatch(/new_card/);

    const after = await orderAction(ctx, o.id, 'new_card');
    expect(after.status).toBe('invoiced');
    stubPay(after.paymentId!);
    await tick(ctx);
    expect(lastOrder(ctx, 'Мария').status).toBe('delivering');
    expect(mandateOf(ctx, 'Мария').paymentMethodId).not.toBe('pm_fail_maria');
  });

  it('out of stock → AI substitute with a new date; new item over budget → invoice link', async () => {
    const { ctx, clock, sent } = await seeded();
    clock.advance(2.5 * DAY);
    await tick(ctx);
    const o = lastOrder(ctx, 'Ирина');
    expect(o.status).toBe('reminded');
    expect(productById(ctx.db, o.items[0].productId)!.sku).toBe('DOG-DRY-15');
    const reminder = sent.find((s) => s.to === 'Ирина')!.text;
    expect(reminder).toMatch(/Нет «Корм для собак средних пород, 12 кг», есть .*15 кг/);
    expect(reminder).toMatch(/следующий заказ около/);

    const inv = await orderAction(ctx, o.id, 'confirm');
    expect(inv.status).toBe('invoiced');
    expect(inv.confirmationUrl).toBeTruthy();
    stubPayInvoice(inv.invoiceId!);
    await tick(ctx);
    expect(lastOrder(ctx, 'Ирина').status).toBe('delivering');
    expect(productById(ctx.db, mandateOf(ctx, 'Ирина').items[0].productId)!.sku).toBe('DOG-DRY-15');
  });

  it('manual stock: the shop gets buttons; no answer by the deadline → cancel without charge, counted as lost revenue', async () => {
    const { ctx, clock, sent } = await seeded();
    clock.advance(1.5 * DAY);
    await tick(ctx);
    const o = lastOrder(ctx, 'Олег');
    await orderAction(ctx, o.id, 'confirm');
    expect(lastOrder(ctx, 'Олег').stockDeadline).toBeTruthy();
    expect(sent.at(-1)).toMatchObject({ to: 'Родник 19' });

    clock.advance(13 * HOUR);
    await tick(ctx);
    expect(lastOrder(ctx, 'Олег')).toMatchObject({ status: 'cancelled', paymentId: null });
    expect(dashboard(ctx, o.shopId).lostByStockTimeout.orders).toBe(1);
  });

  it('manual stock confirmed by the shop → charge', async () => {
    const { ctx, clock } = await seeded();
    clock.advance(1.5 * DAY);
    await tick(ctx);
    const o = lastOrder(ctx, 'Олег');
    await orderAction(ctx, o.id, 'confirm');
    await handleAction(ctx, `s:${o.id}:ok`, {});
    expect(lastOrder(ctx, 'Олег').status).toBe('delivering');
  });

  it('silence: no charge, one more slot; second silence skips the cycle', async () => {
    const { ctx, clock } = await seeded();
    clock.advance(1.5 * DAY);
    await tick(ctx);
    const o = lastOrder(ctx, 'Мария');
    expect(o.status).toBe('reminded');

    clock.advance(Date.parse(o.scheduledFor) - clock.now().getTime() + HOUR);
    await tick(ctx);
    const again = lastOrder(ctx, 'Мария');
    expect(again).toMatchObject({ id: o.id, status: 'reminded', silences: 1, paymentId: null });

    clock.advance(2 * DAY + HOUR);
    await tick(ctx);
    expect(ordersOf(ctx, 'Мария').find((x) => x.id === o.id)).toMatchObject({ status: 'skipped', note: 'silence', paymentId: null });
    expect(ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM payments_log WHERE buyer_id = ? AND order_id IS NOT NULL`, buyerId(ctx, 'Мария'))!.n).toBe(0);
  });

  it('partial refund after a short delivery; cancelling a mandate stops further orders', async () => {
    const { ctx } = await seeded();
    const m = mandateOf(ctx, 'Анна');
    await mandateAction(ctx, m.id, 'accept');
    await tick(ctx);
    const paid = await orderAction(ctx, lastOrder(ctx, 'Анна').id, 'confirm');
    const r = await orderAction(ctx, paid.id, 'refund', 'buyer', { amount: 50000 });
    expect(r).toMatchObject({ status: 'refunded', receiptStatus: 'pending' });
    expect(ctx.db.get<{ amount: number }>(`SELECT amount FROM payments_log WHERE kind = 'refund'`)!.amount).toBe(50000);

    await mandateAction(ctx, m.id, 'cancel');
    await tick(ctx);
    expect(ordersOf(ctx, 'Анна').filter((o) => ['scheduled', 'reminded'].includes(o.status))).toHaveLength(0);
  });
});
