// Mandate cycle: plan → remind → answer → stock → charge/invoice → receipt; refunds.
import type { ReminderAction } from '@regulyar/core';
import { logEvent, moveOrder, nowIso, tellBuyer, tellShop, yk, type Button, type Ctx } from './ctx.ts';
import {
  OPEN_ORDER,
  buyerById,
  estimateOf,
  insert,
  logPayment,
  many,
  mandateById,
  newId,
  one,
  orderById,
  productById,
  productsOf,
  saveEstimate,
  shopById,
  sumItems,
  update,
  type MandateRow,
  type OrderRow,
} from './db/repo.ts';
import { keysOf, monthToDate, receiptFor, settlePaid, unitsOfKey, unitLabel } from './orders.ts';
import { HttpError } from './shops.ts';
import { addDays, DAY, rub, ruDate } from './util.ts';

export const REMIND_DAYS = 3;
export const STOCK_HOURS = 12;
export const RETRY_MINUTES = 60;

const refs = (o: OrderRow) => ({ orderId: o.id, buyerId: o.buyerId, shopId: o.shopId });
const title = (ctx: Ctx, id: string) => productById(ctx.db, id)?.title ?? 'Товар';
const itemsText = (ctx: Ctx, o: OrderRow) => o.items.map((i) => `• ${title(ctx, i.productId)} × ${i.qty} — ${rub(i.price * i.qty)}`).join('\n');

export const reminderButtons = (o: OrderRow): Button[][] => [
  [{ text: 'Подтверждаю', data: `o:${o.id}:confirm` }, { text: 'Раньше', data: `o:${o.id}:earlier` }],
  [{ text: 'Перенести', data: `o:${o.id}:postpone` }, { text: 'Пропустить', data: `o:${o.id}:skip` }],
  [{ text: 'Поправить корзину', data: `o:${o.id}:edit_cart` }],
];

// ---------- mandates ----------

export async function mandateAction(
  ctx: Ctx,
  id: string,
  action: 'accept' | 'pause' | 'resume' | 'cancel' | 'decline' | 'edit',
  args: { budgetPerOrder?: number; budgetPerMonth?: number; autoConfirm?: boolean; items?: { productId: string; qty: number }[] } = {},
) {
  const m = mandateById(ctx.db, id);
  if (!m) throw new HttpError(404, 'Поручение не найдено');
  const buyer = buyerById(ctx.db, m.buyerId)!;
  const r = { buyerId: m.buyerId, shopId: m.shopId };
  const allowed: Record<string, string[]> = {
    accept: ['proposed', 'paused'],
    pause: ['active'],
    resume: ['paused'],
    cancel: ['proposed', 'active', 'paused'],
    decline: ['proposed'],
    edit: ['proposed', 'active', 'paused'],
  };
  if (!allowed[action]?.includes(m.status)) throw new HttpError(409, `Нельзя ${action} из статуса ${m.status}`);

  if (action === 'edit' || action === 'accept') {
    const patch: Partial<MandateRow> = {};
    for (const k of ['budgetPerOrder', 'budgetPerMonth'] as const) {
      const v = args[k];
      if (v === undefined) continue;
      if (!Number.isInteger(v) || v < 100 || v > 100_000_000) throw new HttpError(400, `${k}: целое число копеек`);
      patch[k] = v;
    }
    if ((patch.budgetPerOrder ?? m.budgetPerOrder) > (patch.budgetPerMonth ?? m.budgetPerMonth))
      throw new HttpError(400, 'Бюджет на заказ больше бюджета на месяц');
    if (args.autoConfirm !== undefined) patch.autoConfirm = !!args.autoConfirm; // explicit opt-in only
    if (args.items) {
      if (!args.items.length) throw new HttpError(400, 'Корзина пуста');
      for (const i of args.items) {
        const p = productById(ctx.db, i.productId);
        if (!p || p.shopId !== m.shopId || !Number.isInteger(i.qty) || i.qty < 1) throw new HttpError(400, 'Неверный товар в корзине');
      }
      patch.items = args.items.map(({ productId, qty }) => ({ productId, qty }));
    }
    if (action === 'accept') {
      const pm = ctx.db.get<{ payment_method_id: string }>('SELECT payment_method_id FROM payment_methods WHERE buyer_id = ? AND shop_id = ?', m.buyerId, m.shopId);
      patch.status = 'active';
      patch.paymentMethodId = pm?.payment_method_id ?? null;
      if (!m.nextOrderAt || m.nextOrderAt < nowIso(ctx)) patch.nextOrderAt = addDays(nowIso(ctx), REMIND_DAYS + 1);
    }
    update(ctx.db, 'mandates', id, patch);
    logEvent(ctx, 'buyer', action === 'accept' ? 'mandate.accepted' : 'mandate.edited', { ...patch }, r);
    const after = mandateById(ctx.db, id)!;
    if (action === 'accept')
      await tellBuyer(
        ctx,
        buyer,
        `Поручение создано: до ${rub(after.budgetPerOrder)} за раз, до ${rub(after.budgetPerMonth)} в месяц. ` +
          `Следующая доставка — около ${ruDate(after.nextOrderAt!)}; за ${REMIND_DAYS} дня спросим «как запасы?». ` +
          `Без вашего «Подтверждаю» не списываем.` +
          (after.paymentMethodId ? '' : ' Карта не сохранена — пришлём ссылку на оплату.'),
        [],
        r,
      );
    // a planned but not yet reminded order follows the edited cart
    if (patch.items) {
      const open = one<OrderRow>(ctx.db, `SELECT * FROM orders WHERE mandate_id = ? AND status = 'scheduled'`, id);
      if (open) {
        const items = after.items.map((i) => ({ ...i, price: productById(ctx.db, i.productId)!.price }));
        update(ctx.db, 'orders', open.id, { items, total: sumItems(items) });
      }
    }
    return after;
  }

  const status = action === 'pause' ? 'paused' : action === 'resume' ? 'active' : 'cancelled';
  update(ctx.db, 'mandates', id, { status });
  logEvent(ctx, 'buyer', `mandate.${action}`, {}, r);
  if (status !== 'active') {
    // 376-FZ: after a refusal the saved method is not used again
    for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE mandate_id = ? AND status IN ${OPEN_ORDER}`, id))
      if (o.status !== 'invoiced' || status === 'cancelled') moveOrder(ctx, o, 'cancel');
  }
  if (action === 'cancel')
    await tellBuyer(ctx, buyer, 'Поручение отменено. Сохранённый способ оплаты по нему больше не используется.', [], r);
  if (action === 'pause') await tellBuyer(ctx, buyer, 'Поручение на паузе. Возобновить можно в «Мои поручения».', [], r);
  return mandateById(ctx.db, id)!;
}

// ---------- planning & reminders ----------

export function planOrders(ctx: Ctx) {
  const now = nowIso(ctx);
  const due = many<MandateRow>(
    ctx.db,
    `SELECT * FROM mandates m WHERE status = 'active' AND next_order_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.mandate_id = m.id AND o.status IN ${OPEN_ORDER})`,
  );
  for (const m of due) {
    const items = m.items.map((i) => ({ ...i, price: productById(ctx.db, i.productId)?.price ?? 0 }));
    const scheduledFor = m.nextOrderAt! < now ? addDays(now, 1) : m.nextOrderAt!;
    const id = newId('o');
    insert(ctx.db, 'orders', {
      id,
      mandateId: m.id,
      shopId: m.shopId,
      buyerId: m.buyerId,
      items,
      total: sumItems(items),
      status: 'scheduled',
      scheduledFor,
      silences: 0,
      chargeAttempts: 0,
      createdAt: now,
      updatedAt: now,
    });
    logEvent(ctx, 'agent', 'order.planned', { scheduledFor, total: sumItems(items) }, { orderId: id, buyerId: m.buyerId, shopId: m.shopId });
  }
}

/** Out-of-stock lines get an AI substitute (same key, other pack); the new date is recalculated. */
async function substituteMissing(ctx: Ctx, order: OrderRow): Promise<{ order: OrderRow; note: string }> {
  const catalog = productsOf(ctx.db, order.shopId);
  const notes: string[] = [];
  const items = [];
  for (const line of order.items) {
    const p = productById(ctx.db, line.productId);
    if (p?.inStock) {
      items.push({ ...line, price: p.price });
      continue;
    }
    const { result, source } = p ? await ctx.ports.ai.suggestSubstitute(p, catalog) : { result: null, source: 'fallback' };
    const sub = result && productById(ctx.db, result.productId);
    if (!p || !sub) {
      notes.push(`«${p?.title ?? 'товар'}» нет в наличии, замены нет — убрали из заказа.`);
      continue;
    }
    items.push({ productId: sub.id, qty: line.qty, price: sub.price });
    const est = estimateOf(ctx.db, order.buyerId, order.shopId, p.normalizedKey);
    let when = '';
    if (est) {
      const r = ctx.ports.core.recalcAfterSubstitution({ estimate: est, oldPack: null, newPack: sub.packSize, qty: line.qty, from: order.scheduledFor });
      when = ` — хватит примерно на ${Math.round(r.intervalDays)} дн., следующий заказ около ${ruDate(r.nextOrderAt)}`;
    }
    notes.push(`Нет «${p.title}», есть «${sub.title}» за ${rub(sub.price)}${when}.`);
    logEvent(ctx, 'agent', 'order.substituted', { from: p.title, to: sub.title, source }, refs(order));
  }
  update(ctx.db, 'orders', order.id, { items, total: sumItems(items) });
  return { order: orderById(ctx.db, order.id)!, note: notes.join('\n') };
}

export async function sendReminders(ctx: Ctx) {
  const limit = addDays(nowIso(ctx), REMIND_DAYS);
  for (let o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE status = 'scheduled' AND scheduled_for <= ?`, limit)) {
    const m = mandateById(ctx.db, o.mandateId!)!;
    const sub = await substituteMissing(ctx, o);
    o = sub.order;
    const buyer = buyerById(ctx.db, o.buyerId)!;
    if (!o.items.length) {
      moveOrder(ctx, o, 'skip', { note: 'nothing_in_stock' });
      update(ctx.db, 'mandates', m.id, { nextOrderAt: addDays(o.scheduledFor, m.intervalDays ?? 30) });
      await tellBuyer(ctx, buyer, `${sub.note}\nВ этот раз везти нечего — ничего не списываем.`, [], refs(o));
      continue;
    }
    o = moveOrder(ctx, o, 'remind', { remindedAt: nowIso(ctx) });
    if (m.autoConfirm) {
      await tellBuyer(ctx, buyer, `Везём ${ruDate(o.scheduledFor)} на ${rub(o.total)} (вы включили «везите без вопросов»).\n${itemsText(ctx, o)}`, [], refs(o));
      await orderAction(ctx, o.id, 'confirm', 'agent');
      continue;
    }
    const overBudget = o.total > m.budgetPerOrder ? `\nСумма выше бюджета ${rub(m.budgetPerOrder)} — после подтверждения пришлём ссылку на оплату.` : '';
    await tellBuyer(
      ctx,
      buyer,
      `Как запасы? ${ruDate(o.scheduledFor)} привезём:\n${itemsText(ctx, o)}\nИтого ${rub(o.total)}.${sub.note ? '\n' + sub.note : ''}${overBudget}\nБез подтверждения ничего не спишем.`,
      reminderButtons(o),
      refs(o),
    );
  }
}

/** No answer → no charge; offer the next slot once, then skip the cycle (core rule 5). */
export async function handleSilence(ctx: Ctx) {
  const now = nowIso(ctx);
  for (let o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE status = 'reminded' AND scheduled_for <= ?`, now)) {
    const buyer = buyerById(ctx.db, o.buyerId)!;
    const m = mandateById(ctx.db, o.mandateId!)!;
    if (o.silences === 0) {
      const next = addDays(now, 2);
      o = moveOrder(ctx, o, 'reschedule', { silences: 1, scheduledFor: next, remindedAt: now });
      logEvent(ctx, 'agent', 'order.silence', { n: 1, nextSlot: next }, refs(o));
      await tellBuyer(ctx, buyer, `Не дождались ответа — ничего не списали и не повезли. Привезти ${ruDate(next)}? Итого ${rub(o.total)}.`, reminderButtons(o), refs(o));
    } else {
      moveOrder(ctx, o, 'skip', { note: 'silence' });
      const next = addDays(o.scheduledFor, m.intervalDays ?? 30);
      update(ctx.db, 'mandates', m.id, { nextOrderAt: next });
      logEvent(ctx, 'agent', 'order.silence', { n: 2, skipped: true, nextOrderAt: next }, refs(o));
      await tellBuyer(ctx, buyer, `Ответа нет — пропускаем этот раз, ничего не списали. Следующий заказ — около ${ruDate(next)}.`, [], refs(o));
    }
  }
}

// ---------- buyer answers ----------

export type OrderAction = ReminderAction | 'cancel' | 'refund' | 'retry' | 'new_card';

export async function orderAction(ctx: Ctx, id: string, action: OrderAction, actor: 'buyer' | 'agent' = 'buyer', args: { amount?: number } = {}) {
  let o = orderById(ctx.db, id);
  if (!o) throw new HttpError(404, 'Заказ не найден');
  const buyer = buyerById(ctx.db, o.buyerId)!;
  const m = o.mandateId ? mandateById(ctx.db, o.mandateId) : undefined;
  logEvent(ctx, actor, 'order.answer', { action }, refs(o));

  if (['earlier', 'postpone', 'skip'].includes(action)) {
    if (!m || !['scheduled', 'reminded'].includes(o.status)) throw new HttpError(409, 'Этот заказ уже нельзя перенести');
    const key = keysOf(ctx, o.items)[0];
    const est = key ? estimateOf(ctx.db, o.buyerId, o.shopId, key) : undefined;
    const interval = m.intervalDays ?? 30;
    const r = est
      ? ctx.ports.core.applyReminderAction({ estimate: est, action: action as ReminderAction, scheduledFor: o.scheduledFor, intervalDays: interval, now: nowIso(ctx) })
      : { estimate: null, scheduledFor: addDays(o.scheduledFor, action === 'earlier' ? -2 : action === 'postpone' ? 7 : interval), intervalDays: interval };
    if (r.estimate) saveEstimate(ctx.db, o.shopId, r.estimate);
    update(ctx.db, 'mandates', m.id, { intervalDays: r.intervalDays });
    const days = Math.round(r.intervalDays);
    const unit = unitLabel(productById(ctx.db, o.items[0]?.productId)?.packSize ?? null);
    const rate = r.estimate ? ` (≈${r.estimate.unitsPerDay.toFixed(2)} ${unit} в день)` : '';
    logEvent(ctx, 'agent', 'consumption.updated', { action, intervalDays: r.intervalDays, unitsPerDay: r.estimate?.unitsPerDay }, refs(o));
    if (action === 'skip') {
      moveOrder(ctx, o, 'skip', { note: 'buyer_skip' });
      update(ctx.db, 'mandates', m.id, { nextOrderAt: r.scheduledFor });
      await tellBuyer(ctx, buyer, `Пропускаем. Учли, что расход меньше: теперь ~${days} дн.${rate}. Следующий заказ — около ${ruDate(r.scheduledFor!)}.`, [], refs(o));
    } else if (action === 'earlier') {
      o = moveOrder(ctx, o, 'reschedule', { scheduledFor: r.scheduledFor!, silences: 0, remindedAt: nowIso(ctx) });
      await tellBuyer(ctx, buyer, `Привезём раньше — ${ruDate(o.scheduledFor)}. Пересчитали расход: теперь ~${days} дн. на упаковку${rate}. Подтверждаете ${rub(o.total)}?`, reminderButtons(o), refs(o));
    } else {
      o = moveOrder(ctx, o, 'reschedule', { scheduledFor: r.scheduledFor!, silences: 0, remindedAt: null });
      update(ctx.db, 'orders', o.id, { status: 'scheduled' }); // remind again 3 days before the new date
      await tellBuyer(ctx, buyer, `Перенесли на ${ruDate(r.scheduledFor!)}. Расход поправили: ~${days} дн.${rate}. Напомним за ${REMIND_DAYS} дня.`, [], refs(o));
    }
    return orderById(ctx.db, id)!;
  }

  switch (action) {
    case 'confirm':
      if (!['scheduled', 'reminded'].includes(o.status)) throw new HttpError(409, `Заказ уже в статусе ${o.status}`);
      o = moveOrder(ctx, o, 'confirm');
      await processOrder(ctx, o);
      return orderById(ctx.db, id)!;
    case 'edit_cart':
      await tellBuyer(ctx, buyer, 'Поправьте корзину по ссылке — дата и сумма пересчитаются.', [[{ text: 'Открыть корзину', url: `${ctx.config.publicUrl}/mandates/${o.mandateId ?? ''}?buyer=${buyer.id}` }]], refs(o));
      return o;
    case 'cancel_mandate':
      if (!m) throw new HttpError(409, 'Заказ не по поручению');
      await mandateAction(ctx, m.id, 'cancel');
      return orderById(ctx.db, id)!;
    case 'cancel':
      if (['paid', 'delivering'].includes(o.status)) return refund(ctx, o, o.total, 'Отмена заказа');
      if (!['scheduled', 'reminded', 'confirmed', 'stock_confirmed', 'invoiced', 'failed'].includes(o.status)) throw new HttpError(409, 'Заказ нельзя отменить');
      o = moveOrder(ctx, o, 'cancel', { note: 'buyer_cancel' });
      await tellBuyer(ctx, buyer, 'Заказ отменён, ничего не списано.', [], refs(o));
      return o;
    case 'refund':
      return refund(ctx, o, args.amount ?? o.total, args.amount && args.amount < o.total ? 'Недовоз' : 'Возврат');
    case 'retry':
      if (o.status !== 'failed') throw new HttpError(409, 'Повторять нечего');
      o = moveOrder(ctx, o, 'confirm', { chargeAttempts: 1, nextAttemptAt: null });
      await charge(ctx, o);
      return orderById(ctx.db, id)!;
    case 'new_card':
      if (o.status !== 'failed') throw new HttpError(409, 'Заказ не в статусе ошибки оплаты');
      return payByLink(ctx, o, true);
  }
  throw new HttpError(400, `Неизвестное действие ${action}`);
}

// ---------- stock & money ----------

/** confirmed → stock check → charge. Safe to call repeatedly (scheduler tick). */
export async function processOrder(ctx: Ctx, o: OrderRow) {
  const shop = shopById(ctx.db, o.shopId)!;
  if (o.status === 'confirmed') {
    if (shop.stockMode === 'auto') {
      // ponytail: stub МойСклад adapter = our catalog's in_stock flags; real sync via its API/webhooks later
      const missing = o.items.filter((i) => !productById(ctx.db, i.productId)?.inStock);
      if (missing.length) {
        o = moveOrder(ctx, o, 'stock_fail', { note: 'out_of_stock' });
        await tellBuyer(ctx, buyerById(ctx.db, o.buyerId)!, 'Товара не оказалось на складе — заказ отменён, ничего не списано.', [], refs(o));
        return o;
      }
      o = moveOrder(ctx, o, 'stock_ok');
      logEvent(ctx, 'system', 'stock.auto_confirmed', { via: 'МойСклад (заглушка)' }, refs(o));
    } else if (!o.stockDeadline) {
      const deadline = new Date(ctx.clock.now().getTime() + STOCK_HOURS * 3_600_000).toISOString();
      update(ctx.db, 'orders', o.id, { stockDeadline: deadline });
      await tellShop(
        ctx,
        shop,
        `Подтвердите наличие до ${new Date(deadline).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} (МСК):\n${itemsText(ctx, o)}\nИтого ${rub(o.total)}. Без подтверждения заказ отменится без списания.`,
        [[{ text: 'Есть, собираем', data: `s:${o.id}:ok` }, { text: 'Нет в наличии', data: `s:${o.id}:no` }]],
        refs(o),
      );
      return orderById(ctx.db, o.id)!;
    } else if (o.stockDeadline <= nowIso(ctx)) {
      o = moveOrder(ctx, o, 'stock_fail', { note: 'stock_timeout' });
      logEvent(ctx, 'agent', 'stock.timeout', { lostRevenue: o.total }, refs(o));
      await tellBuyer(ctx, buyerById(ctx.db, o.buyerId)!, 'Магазин не подтвердил наличие вовремя — заказ отменён, ничего не списано.', [], refs(o));
      await tellShop(ctx, shop, `Заказ на ${rub(o.total)} отменён: наличие не подтверждено вовремя. С МойСкладом подтверждение автоматическое.`, [], refs(o));
      return o;
    } else return o;
  }
  if (o.status === 'stock_confirmed' && (!o.nextAttemptAt || o.nextAttemptAt <= nowIso(ctx))) await charge(ctx, o);
  return orderById(ctx.db, o.id)!;
}

export async function stockAnswer(ctx: Ctx, id: string, ok: boolean) {
  let o = orderById(ctx.db, id);
  if (!o || o.status !== 'confirmed') throw new HttpError(409, 'Заказ не ждёт подтверждения наличия');
  logEvent(ctx, 'shop', ok ? 'stock.confirmed' : 'stock.missing', {}, refs(o));
  if (ok) {
    o = moveOrder(ctx, o, 'stock_ok');
    return processOrder(ctx, o);
  }
  for (const i of o.items) update(ctx.db, 'products', i.productId, { inStock: false });
  o = moveOrder(ctx, o, 'stock_fail', { note: 'out_of_stock' });
  await tellBuyer(ctx, buyerById(ctx.db, o.buyerId)!, 'Магазин сообщил, что товара нет в наличии — заказ отменён, ничего не списано. В следующий раз предложим замену.', [], refs(o));
  return o;
}

const DECLINE: Record<string, string> = {
  insufficient_funds: 'недостаточно средств',
  card_expired: 'истёк срок действия карты',
  permission_revoked: 'вы отозвали разрешение на списания',
  payment_method_restricted: 'операции по карте ограничены',
  issuer_unavailable: 'банк недоступен',
  general_decline: 'банк отклонил платёж',
};

/** Budget rules decide; the AI never picks the amount (core rule 6). */
export async function charge(ctx: Ctx, o: OrderRow) {
  const m = o.mandateId ? mandateById(ctx.db, o.mandateId) : undefined;
  if (!m) return payByLink(ctx, o, false);
  const mandateKeys = new Set(m.items.map((i) => i.productId));
  const decision = ctx.ports.core.decideCharge({
    total: o.total,
    budgetPerOrder: m.budgetPerOrder,
    budgetPerMonth: m.budgetPerMonth,
    monthToDate: monthToDate(ctx, o.buyerId, o.shopId),
    hasSavedMethod: !!m.paymentMethodId,
    hasNewItem: o.items.some((i) => !mandateKeys.has(i.productId)),
  });
  logEvent(ctx, 'agent', 'charge.decided', { ...decision }, refs(o));
  if (decision.kind === 'invoice') return invoice(ctx, o, decision.reason);

  const shop = shopById(ctx.db, o.shopId)!;
  const attempt = o.chargeAttempts + 1;
  let pay;
  try {
    pay = await yk(ctx, shop).createPayment({ amount: o.total, description: `Заказ по поручению, «${shop.name}»`.slice(0, 128), receipt: receiptFor(ctx, o), paymentMethodId: m.paymentMethodId! });
  } catch (e) {
    pay = { id: `err_${newId()}`, status: 'canceled' as const, cancellationReason: String((e as Error).message ?? e).slice(0, 200) };
  }
  logPayment(ctx.db, { id: pay.id, kind: 'payment', buyerId: o.buyerId, shopId: o.shopId, orderId: o.id, amount: o.total, status: pay.status, paymentMethodId: m.paymentMethodId, createdAt: nowIso(ctx) });
  if (pay.status === 'succeeded') return settlePaid(ctx, o, pay);
  if (pay.status === 'pending' || pay.status === 'waiting_for_capture') {
    update(ctx.db, 'orders', o.id, { paymentId: pay.id, chargeAttempts: attempt });
    return moveOrder(ctx, orderById(ctx.db, o.id)!, 'invoice', { note: 'charge_pending' });
  }
  const reason = DECLINE[pay.cancellationReason ?? ''] ?? pay.cancellationReason ?? 'платёж отклонён';
  logEvent(ctx, 'agent', 'charge.failed', { attempt, reason }, refs(o));
  if (attempt < 2) {
    update(ctx.db, 'orders', o.id, { chargeAttempts: attempt, failReason: reason, nextAttemptAt: new Date(ctx.clock.now().getTime() + RETRY_MINUTES * 60_000).toISOString() });
    return orderById(ctx.db, o.id)!;
  }
  o = moveOrder(ctx, o, 'pay_fail', { chargeAttempts: attempt, failReason: reason, nextAttemptAt: null });
  await tellBuyer(
    ctx,
    buyerById(ctx.db, o.buyerId)!,
    `Не получилось списать ${rub(o.total)}: ${reason}. Попробовали дважды, больше без вас не пробуем.`,
    [[{ text: 'Повторить', data: `o:${o.id}:retry` }, { text: 'Другая карта', data: `o:${o.id}:new_card` }]],
    refs(o),
  );
  return o;
}

const REASON: Record<string, string> = {
  over_order_budget: 'сумма выше бюджета на заказ',
  over_month_budget: 'превышен бюджет на месяц',
  new_item: 'в заказе новый товар',
  no_saved_method: 'нет сохранённого способа оплаты',
};

async function invoice(ctx: Ctx, o: OrderRow, reason: string) {
  const shop = shopById(ctx.db, o.shopId)!;
  const inv = await yk(ctx, shop).createInvoice({ amount: o.total, description: `Заказ в «${shop.name}»`.slice(0, 128), receipt: receiptFor(ctx, o) });
  logPayment(ctx.db, { id: inv.id, kind: 'invoice', buyerId: o.buyerId, shopId: o.shopId, orderId: o.id, amount: o.total, status: inv.status, createdAt: nowIso(ctx) });
  o = moveOrder(ctx, o, 'invoice', { invoiceId: inv.id, confirmationUrl: inv.url });
  await tellBuyer(
    ctx,
    buyerById(ctx.db, o.buyerId)!,
    `${REASON[reason] ?? reason} — без вас не списываем. Оплатите ${rub(o.total)} по ссылке (там можно выбрать «Плати частями», если магазин их включил).`,
    inv.url ? [[{ text: `Оплатить ${rub(o.total)}`, url: inv.url }]] : [],
    refs(o),
  );
  return o;
}

/** Hosted payment page that also saves a new card (failed charge → «Другая карта», storefront without mandate). */
async function payByLink(ctx: Ctx, o: OrderRow, saveCard: boolean) {
  const shop = shopById(ctx.db, o.shopId)!;
  const pay = await yk(ctx, shop).createPayment({ amount: o.total, description: `Заказ в «${shop.name}»`.slice(0, 128), receipt: receiptFor(ctx, o), savePaymentMethod: saveCard });
  logPayment(ctx.db, { id: pay.id, kind: 'payment', buyerId: o.buyerId, shopId: o.shopId, orderId: o.id, amount: o.total, status: pay.status, createdAt: nowIso(ctx) });
  o = moveOrder(ctx, o, 'invoice', { paymentId: pay.id, invoiceId: null, confirmationUrl: pay.confirmationUrl ?? null });
  await tellBuyer(ctx, buyerById(ctx.db, o.buyerId)!, `Оплатите ${rub(o.total)} новой картой — она заменит старую в поручении.`, pay.confirmationUrl ? [[{ text: 'Оплатить', url: pay.confirmationUrl }]] : [], refs(o));
  return o;
}

/** Full or partial refund with a receipt (core rule 10). */
export async function refund(ctx: Ctx, o: OrderRow, amount: number, why: string) {
  if (!['paid', 'delivering', 'delivered'].includes(o.status) || !o.paymentId) throw new HttpError(409, 'Возвращать нечего: заказ не оплачен');
  if (!Number.isInteger(amount) || amount < 1 || amount > o.total) throw new HttpError(400, 'Сумма возврата: от 1 коп. до суммы заказа');
  // receipt lines for a partial refund: scale down proportionally, last line absorbs rounding
  let rest = amount;
  const lines = o.items.map((i, n) => {
    const part = n === o.items.length - 1 ? rest : Math.round((i.price * i.qty * amount) / o.total);
    rest -= part;
    return { productId: i.productId, qty: 1, price: part };
  });
  const shop = shopById(ctx.db, o.shopId)!;
  const r = await yk(ctx, shop).createRefund({ paymentId: o.paymentId, amount, description: `${why}: ${shop.name}`.slice(0, 128), receipt: receiptFor(ctx, o, lines) });
  logPayment(ctx.db, { id: r.id, kind: 'refund', buyerId: o.buyerId, shopId: o.shopId, orderId: o.id, amount, status: r.status, createdAt: nowIso(ctx) });
  o = moveOrder(ctx, o, 'refund', { refundId: r.id, receiptStatus: 'pending', note: `refund:${amount}` });
  logEvent(ctx, 'agent', 'refund.created', { amount, partial: amount < o.total, why }, refs(o));
  await tellBuyer(ctx, buyerById(ctx.db, o.buyerId)!, `${why}: вернули ${rub(amount)}. Чек возврата придёт на почту/телефон.`, [], refs(o));
  return o;
}

// ---------- polling ----------

export async function pollPayments(ctx: Ctx) {
  for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE status = 'invoiced'`)) {
    const client = yk(ctx, shopById(ctx.db, o.shopId)!);
    try {
      if (o.invoiceId) {
        const inv = await client.getInvoice(o.invoiceId);
        if (inv.status === 'succeeded' || inv.status === 'paid') {
          const pay = inv.paymentId ? await client.getPayment(inv.paymentId).catch(() => ({ id: inv.paymentId!, status: 'succeeded' as const })) : { id: o.invoiceId, status: 'succeeded' as const };
          await settlePaid(ctx, o, pay);
        } else if (inv.status === 'canceled' || inv.status === 'expired') moveOrder(ctx, o, 'cancel', { note: 'invoice_expired' });
      } else if (o.paymentId) {
        const pay = await client.getPayment(o.paymentId);
        if (pay.status === 'succeeded') await settlePaid(ctx, o, pay);
        else if (pay.status === 'canceled') moveOrder(ctx, o, 'cancel', { note: 'payment_canceled', failReason: pay.cancellationReason ?? null });
      }
    } catch (e) {
      logEvent(ctx, 'system', 'poll.error', { error: String(e) }, refs(o));
    }
  }
}

export async function pollReceipts(ctx: Ctx) {
  for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE receipt_status = 'pending' AND payment_id IS NOT NULL`)) {
    try {
      const list = await yk(ctx, shopById(ctx.db, o.shopId)!).getReceipts(o.refundId ? { refundId: o.refundId } : { paymentId: o.paymentId! });
      const r = list[0];
      if (r && r.status !== 'pending') {
        update(ctx.db, 'orders', o.id, { receiptStatus: r.status });
        logEvent(ctx, 'system', 'receipt.registered', { status: r.status, type: r.type, receiptId: r.id }, refs(o));
      }
    } catch (e) {
      logEvent(ctx, 'system', 'poll.error', { error: String(e) }, refs(o));
    }
  }
}

/** ponytail: delivery is the shop's job; we mark it delivered 12 h after the scheduled date. */
export function markDelivered(ctx: Ctx) {
  const now = nowIso(ctx);
  const cutoff = new Date(ctx.clock.now().getTime() - DAY / 2).toISOString();
  for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE status = 'delivering' AND scheduled_for <= ? AND updated_at <= ?`, now, cutoff))
    moveOrder(ctx, o, 'deliver');
}
