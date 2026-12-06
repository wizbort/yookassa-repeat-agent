// Money paths: charge by saved method (claimed via 'charging' first — no double charge),
// invoice link, new card, refunds, and polling YooKassa for payments, invoices and receipts.
import { decideCharge, transition } from '@regulyar/core';
import { findPaymentByChargeRef } from '@regulyar/yookassa';
import { logEvent, moveOrder, nowIso, tellBuyer, tellShop, yk, type Ctx } from './ctx.ts';
import { buyerById, logPayment, many, mandateById, orderById, productById, shopById, update, type OrderRow } from './db/repo.ts';
import { HttpError } from './errors.ts';
import { monthToDate, receiptFor, settlePaid } from './orders.ts';
import { rub } from './util.ts';

export const RETRY_MINUTES = 60;
/** A charge with no trace in YooKassa after this long did not reach it. */
const LOST_CHARGE_MINUTES = 5;

/** Charges whose create_payment is awaiting an answer in this process: reconciliation leaves them alone. */
const inFlight = new Set<string>();

const refs = (o: OrderRow) => ({ orderId: o.id, buyerId: o.buyerId, shopId: o.shopId });
const inMinutes = (ctx: Ctx, m: number) => new Date(ctx.clock.now().getTime() + m * 60_000).toISOString();

const DECLINE: Record<string, string> = {
  insufficient_funds: 'недостаточно средств',
  card_expired: 'истёк срок действия карты',
  permission_revoked: 'вы отозвали разрешение на списания',
  payment_method_restricted: 'операции по карте ограничены',
  issuer_unavailable: 'банк недоступен',
  general_decline: 'банк отклонил платёж',
};
const declineText = (p: unknown) => DECLINE[(p as { cancellationReason?: string }).cancellationReason ?? ''] ?? 'банк отклонил платёж';

const REASON: Record<string, string> = {
  over_order_budget: 'Сумма выше бюджета на заказ',
  over_month_budget: 'Превышен бюджет на месяц',
  new_item: 'В заказе новый товар',
  no_saved_method: 'Нет сохранённого способа оплаты',
};

/** Budget rules decide (core rule 6); the AI never picks the amount. */
export async function charge(ctx: Ctx, o: OrderRow) {
  const m = o.mandateId ? mandateById(ctx.db, o.mandateId) : undefined;
  if (!m || !['stock_confirmed', 'failed'].includes(o.status)) return o; // 'charging' = already in flight
  const decision = decideCharge(o, m, monthToDate(ctx, m.id), ctx.clock.now());
  if (decision.kind === 'hold') return o;
  if (decision.kind === 'invoice') return invoice(ctx, o, decision.reason);

  const now = nowIso(ctx);
  const attempt = o.chargeAttempts + 1;
  const chargeRef = `R-${o.id}-${attempt}`;
  transition(o, 'charge'); // validates; the conditional UPDATE below is the actual claim
  const claimed = ctx.db.run(
    `UPDATE orders SET status = 'charging', charge_ref = ?, charge_started_at = ?, charge_attempts = ?, payment_id = NULL, updated_at = ?
     WHERE id = ? AND status IN ('stock_confirmed','failed')`,
    chargeRef,
    now,
    attempt,
    now,
    o.id,
  );
  if (claimed.changes !== 1) return orderById(ctx.db, o.id)!; // someone else is charging it
  logEvent(ctx, 'agent', 'charge.started', `Бюджет в норме — списываем ${rub(o.total)} по сохранённому способу оплаты (попытка ${attempt})`, { chargeRef, attempt }, refs(o));
  o = orderById(ctx.db, o.id)!;
  const shop = shopById(ctx.db, o.shopId)!;
  let pay;
  inFlight.add(o.id);
  try {
    pay = await yk(ctx, shop, refs(o)).createPayment({
      amount: o.total,
      description: `${chargeRef} Регуляр: «${shop.name}»`.slice(0, 128),
      receipt: receiptFor(ctx, o),
      paymentMethodId: m.paymentMethodId!,
    });
  } catch (e) {
    // may or may not have reached YooKassa: stay 'charging', reconcile by chargeRef on the next tick
    logEvent(ctx, 'system', 'charge.unknown', 'Ответ ЮKassa не получен — сверим платёж по номеру попытки', { error: String((e as Error).message ?? e).slice(0, 200) }, refs(o));
    return o;
  } finally {
    inFlight.delete(o.id);
  }
  update(ctx.db, 'orders', o.id, { paymentId: pay.id });
  logPayment(ctx.db, { id: pay.id, kind: 'repeat', buyerId: o.buyerId, shopId: o.shopId, orderId: o.id, amount: o.total, status: pay.status, chargeRef, createdAt: now });
  return applyChargeResult(ctx, orderById(ctx.db, o.id)!, pay);
}

async function applyChargeResult(ctx: Ctx, o: OrderRow, pay: { id: string; status: string; paymentMethodId?: string }) {
  if (pay.status === 'succeeded') return settlePaid(ctx, o, pay);
  if (pay.status === 'canceled') return failCharge(ctx, o, declineText(pay));
  return o; // pending: reconcileCharging picks it up
}

async function failCharge(ctx: Ctx, o: OrderRow, reason: string) {
  const retry = o.chargeAttempts < 2;
  o = moveOrder(ctx, o, 'fail', { failReason: reason, nextAttemptAt: retry ? inMinutes(ctx, RETRY_MINUTES) : null });
  logEvent(ctx, 'agent', 'charge.failed', `Списание не прошло: ${reason}. ${retry ? `Повторим через ${RETRY_MINUTES} мин.` : 'Спрашиваем покупателя.'}`, { attempt: o.chargeAttempts, reason }, refs(o));
  if (!retry)
    await tellBuyer(
      ctx,
      buyerById(ctx.db, o.buyerId)!,
      `Не получилось списать ${rub(o.total)}: ${reason}. Попробовали дважды — дальше без вас не пробуем.`,
      [[{ text: 'Повторить', data: `o:${o.id}:retry` }, { text: 'Другая карта', data: `o:${o.id}:new_card` }]],
      refs(o),
    );
  if (!retry)
    await tellShop(ctx, shopById(ctx.db, o.shopId)!, `Не прошло списание ${rub(o.total)} у покупателя ${buyerById(ctx.db, o.buyerId)!.name}: ${reason}. Покупателю предложили повторить или привязать другую карту.`, [], refs(o));
  return o;
}

/** Orders stuck in 'charging' (crash, timeout, pending payment): settle by YooKassa's answer. */
export async function reconcileCharging(ctx: Ctx) {
  for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE status = 'charging'`)) {
    if (inFlight.has(o.id)) continue;
    const client = yk(ctx, shopById(ctx.db, o.shopId)!, refs(o));
    try {
      // YooKassa's created_at is real time, not the demo clock: search the last day
      const pay = o.paymentId ? await client.getPayment(o.paymentId) : await findPaymentByChargeRef(client, o.chargeRef!, new Date(Date.now() - 86_400_000).toISOString());
      if (pay) {
        if (!o.paymentId) update(ctx.db, 'orders', o.id, { paymentId: pay.id });
        logPayment(ctx.db, { id: pay.id, kind: 'repeat', buyerId: o.buyerId, shopId: o.shopId, orderId: o.id, amount: o.total, status: pay.status, chargeRef: o.chargeRef, createdAt: nowIso(ctx) });
        await applyChargeResult(ctx, orderById(ctx.db, o.id)!, pay);
      } else if (Date.parse(nowIso(ctx)) - Date.parse(o.chargeStartedAt!) > LOST_CHARGE_MINUTES * 60_000) {
        await failCharge(ctx, o, 'платёж не дошёл до ЮKassa');
      }
    } catch (e) {
      logEvent(ctx, 'system', 'poll.error', '', { error: String(e).slice(0, 200) }, refs(o));
    }
  }
}

async function invoice(ctx: Ctx, o: OrderRow, reason: string) {
  const shop = shopById(ctx.db, o.shopId)!;
  const inv = await yk(ctx, shop, refs(o)).createInvoice({
    amount: o.total,
    description: `Заказ в «${shop.name}»`.slice(0, 128),
    cart: o.items.map((i) => ({ description: (productById(ctx.db, i.productId)?.title ?? 'Товар').slice(0, 128), price: i.price, quantity: i.qty })),
    // real time: YooKassa checks it against its own clock, not the demo clock
    expiresAt: new Date(Date.now() + 3 * 86_400_000),
    receipt: receiptFor(ctx, o),
  });
  logPayment(ctx.db, { id: inv.id, kind: 'invoice', buyerId: o.buyerId, shopId: o.shopId, orderId: o.id, amount: o.total, status: inv.status, createdAt: nowIso(ctx) });
  o = moveOrder(ctx, o, 'invoice', { invoiceId: inv.id, confirmationUrl: inv.url ?? null });
  logEvent(ctx, 'agent', 'invoice.created', `${REASON[reason] ?? reason} — без покупателя не списываем, отправили ссылку на оплату ${rub(o.total)}`, { reason }, refs(o));
  await tellBuyer(
    ctx,
    buyerById(ctx.db, o.buyerId)!,
    `${REASON[reason] ?? reason} — без вас не списываем. Оплатите ${rub(o.total)} по ссылке (там можно выбрать «Плати частями», если магазин их включил).`,
    inv.url ? [[{ text: `Оплатить ${rub(o.total)}`, url: inv.url }]] : [],
    refs(o),
  );
  return o;
}

/** «Другая карта»: hosted payment page that saves the new method; it replaces the old one in the mandate. */
export async function payWithNewCard(ctx: Ctx, o: OrderRow) {
  if (o.status !== 'failed') throw new HttpError(409, 'Заказ не ждёт оплаты');
  const shop = shopById(ctx.db, o.shopId)!;
  const pay = await yk(ctx, shop, refs(o)).createPayment({ amount: o.total, description: `Заказ в «${shop.name}»`.slice(0, 128), receipt: receiptFor(ctx, o), savePaymentMethod: 'required' });
  logPayment(ctx.db, { id: pay.id, kind: 'initial', buyerId: o.buyerId, shopId: o.shopId, orderId: o.id, amount: o.total, status: pay.status, createdAt: nowIso(ctx) });
  o = moveOrder(ctx, o, 'invoice', { paymentId: pay.id, invoiceId: null, confirmationUrl: pay.confirmationUrl ?? null });
  await tellBuyer(ctx, buyerById(ctx.db, o.buyerId)!, `Оплатите ${rub(o.total)} новой картой — она заменит старую в поручении.`, pay.confirmationUrl ? [[{ text: 'Оплатить', url: pay.confirmationUrl }]] : [], refs(o));
  return o;
}

/** Full or partial refund with its own receipt (core rule 10). */
export async function refund(ctx: Ctx, o: OrderRow, amount: number, why: string) {
  if (!['paid', 'delivering', 'delivered'].includes(o.status) || !o.paymentId) throw new HttpError(409, 'Возвращать нечего: заказ не оплачен');
  if (!Number.isInteger(amount) || amount < 1 || amount > o.total) throw new HttpError(400, 'Сумма возврата: от 1 коп. до суммы заказа');
  // receipt lines for a partial refund: scale each line, the last one absorbs rounding
  let rest = amount;
  const lines = o.items.map((i, n) => {
    const part = n === o.items.length - 1 ? rest : Math.round((i.price * i.qty * amount) / o.total);
    rest -= part;
    return { productId: i.productId, qty: 1, price: part };
  });
  const shop = shopById(ctx.db, o.shopId)!;
  const client = yk(ctx, shop, refs(o));
  // get_refunds: what was already returned on this payment, so we never refund more than was paid
  const done = (await client.getRefunds({ paymentId: o.paymentId })).items.filter((x) => x.paymentId === o.paymentId && x.status !== 'canceled');
  const refunded = done.reduce((s, x) => s + x.amount, 0);
  if (amount > o.total - refunded) throw new HttpError(409, `Уже возвращено ${rub(refunded)}, осталось ${rub(o.total - refunded)}`);
  let r = await client.createRefund({ paymentId: o.paymentId, amount, description: `${why}: ${shop.name}`.slice(0, 128), receipt: receiptFor(ctx, o, lines.filter((l) => l.price > 0)) });
  // get_refund: confirm the final status (refunds may come back as pending)
  if (r.status === 'pending') r = await client.getRefund(r.id).catch(() => r);
  logPayment(ctx.db, { id: r.id, kind: 'refund', buyerId: o.buyerId, shopId: o.shopId, orderId: o.id, amount, status: r.status, createdAt: nowIso(ctx) });
  o = moveOrder(ctx, o, 'refund', { refundId: r.id, receiptStatus: 'pending', note: `refund:${amount}` });
  logEvent(ctx, 'agent', 'refund.created', `${why}: вернули ${rub(amount)}${amount < o.total ? ' (частично)' : ''} с чеком возврата`, { amount, partial: amount < o.total }, refs(o));
  await tellBuyer(ctx, buyerById(ctx.db, o.buyerId)!, `${why}: вернули ${rub(amount)}. Чек возврата придёт туда же, куда и чек покупки.`, [], refs(o));
  return o;
}

/** Buyer-paid links (storefront, invoice, new card). */
export async function pollPayments(ctx: Ctx) {
  for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE status = 'invoiced'`)) await pollPayment(ctx, o);
}

/** One buyer-paid order: also called when the web asks for its status right after the payment page. */
export async function pollPayment(ctx: Ctx, o: OrderRow) {
  if (o.status !== 'invoiced') return;
  const client = yk(ctx, shopById(ctx.db, o.shopId)!, refs(o));
  try {
    if (o.invoiceId) {
      const inv = await client.getInvoice(o.invoiceId);
      if (inv.status === 'succeeded' && inv.payment) {
        const pay = await client.getPayment(inv.payment.id).catch(() => ({ id: inv.payment!.id }));
        await settlePaid(ctx, o, pay);
      } else if (inv.status === 'canceled' || inv.status === 'expired') moveOrder(ctx, o, 'cancel', { note: 'invoice_expired' });
    } else if (o.paymentId) {
      const pay = await client.getPayment(o.paymentId);
      if (pay.status === 'succeeded') await settlePaid(ctx, o, pay);
      else if (pay.status === 'canceled') moveOrder(ctx, o, 'cancel', { note: 'payment_canceled' });
    }
  } catch (e) {
    logEvent(ctx, 'system', 'poll.error', '', { error: String(e).slice(0, 200) }, refs(o));
  }
}

export async function pollReceipts(ctx: Ctx) {
  for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE receipt_status = 'pending' AND payment_id IS NOT NULL`)) {
    try {
      const { items } = await yk(ctx, shopById(ctx.db, o.shopId)!, refs(o)).getReceipts(o.refundId ? { refundId: o.refundId } : { paymentId: o.paymentId! });
      const r = items[0];
      if (r && r.status !== 'pending') {
        update(ctx.db, 'orders', o.id, { receiptStatus: r.status as OrderRow['receiptStatus'] });
        logEvent(ctx, 'system', 'receipt.registered', `Чек ${r.type === 'refund' ? 'возврата' : 'оплаты'} зарегистрирован в ФНС (${r.status})`, { status: r.status, type: r.type }, refs(o));
      }
    } catch (e) {
      logEvent(ctx, 'system', 'poll.error', '', { error: String(e).slice(0, 200) }, refs(o));
    }
  }
}
