// Mandate cycle: plan → remind (3 days before) → answer or silence → stock → money (money.ts).
import type { ConsumptionEstimate, ReminderAction } from '@regulyar/core';
import { applyNoAnswer, applyReminderAction, findEstimate, planNextOrder, recalcAfterSubstitution, REMINDER_LEAD_DAYS, unitsOf } from '@regulyar/core';
import { logEvent, moveOrder, nowIso, saveCoreEvents, tellBuyer, tellShop, type Button, type Ctx } from './ctx.ts';
import {
  OPEN_ORDER,
  buyerById,
  estimatesOf,
  insert,
  many,
  mandateById,
  newId,
  orderById,
  paymentMethodOf,
  productById,
  productsOf,
  purchasesOf,
  saveEstimate,
  shopById,
  sumItems,
  update,
  type MandateRow,
  type OrderRow,
} from './db/repo.ts';
import { HttpError } from './errors.ts';
import { charge, payWithNewCard, refund } from './money.ts';
import { DAY, rub, ruDate } from './util.ts';

export const STOCK_HOURS = 12;
/** The buyer has at least this long to answer a reminder. */
const ANSWER_DAYS = 1;

const refs = (o: { id: string; buyerId: string; shopId: string }) => ({ orderId: o.id, buyerId: o.buyerId, shopId: o.shopId });
const title = (ctx: Ctx, id: string) => productById(ctx.db, id)?.title ?? 'Товар';
const itemsText = (ctx: Ctx, o: OrderRow) => o.items.map((i) => `• ${title(ctx, i.productId)} × ${i.qty} — ${rub(i.price * i.qty)}`).join('\n');
const addMs = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();

export const reminderButtons = (o: { id: string }): Button[][] => [
  [{ text: 'Подтверждаю', data: `o:${o.id}:confirm` }, { text: 'Раньше', data: `o:${o.id}:earlier` }],
  [{ text: 'Перенести', data: `o:${o.id}:postpone` }, { text: 'Пропустить', data: `o:${o.id}:skip` }],
  [{ text: 'Поправить корзину', data: `o:${o.id}:edit_cart` }],
];

// ---------- mandates ----------

export type MandateCommand = 'accept' | 'pause' | 'resume' | 'cancel' | 'decline' | 'edit';

export async function mandateAction(
  ctx: Ctx,
  id: string,
  action: MandateCommand,
  args: { budgetPerOrder?: unknown; budgetPerMonth?: unknown; autoConfirm?: unknown; items?: unknown } = {},
) {
  const m = mandateById(ctx.db, id);
  if (!m) throw new HttpError(404, 'Поручение не найдено');
  if (action === 'pause' && m.status === 'paused') action = 'resume'; // the web toggles
  const r = { buyerId: m.buyerId, shopId: m.shopId };
  const allowed: Record<MandateCommand, string[]> = {
    accept: ['proposed', 'paused'],
    pause: ['active'],
    resume: ['paused'],
    cancel: ['proposed', 'active', 'paused'],
    decline: ['proposed'],
    edit: ['proposed', 'active', 'paused'],
  };
  if (!allowed[action].includes(m.status)) throw new HttpError(409, 'Это действие сейчас недоступно для поручения');
  const buyer = buyerById(ctx.db, m.buyerId)!;

  if (action === 'edit' || action === 'accept') {
    const patch: Partial<MandateRow> = {};
    for (const k of ['budgetPerOrder', 'budgetPerMonth'] as const) {
      const v = args[k];
      if (v === undefined || v === null) continue;
      if (!Number.isInteger(v) || (v as number) < 100 || (v as number) > 100_000_000) throw new HttpError(400, 'Бюджет — целое число копеек');
      patch[k] = v as number;
    }
    if ((patch.budgetPerOrder ?? m.budgetPerOrder) > (patch.budgetPerMonth ?? m.budgetPerMonth)) throw new HttpError(400, 'Бюджет на заказ больше бюджета на месяц');
    if (args.autoConfirm !== undefined) patch.autoConfirm = args.autoConfirm === true; // explicit opt-in only
    if (args.items !== undefined) {
      if (!Array.isArray(args.items) || !args.items.length) throw new HttpError(400, 'Корзина пуста');
      patch.items = args.items.map((i: { productId?: unknown; qty?: unknown }) => {
        const p = typeof i?.productId === 'string' ? productById(ctx.db, i.productId) : undefined;
        if (!p || p.shopId !== m.shopId || !Number.isInteger(i.qty) || (i.qty as number) < 1 || (i.qty as number) > 99) throw new HttpError(400, 'Неверный товар в корзине');
        return { productId: p.id, qty: i.qty as number };
      });
    }
    if (action === 'accept') {
      patch.status = 'active';
      patch.paymentMethodId = paymentMethodOf(ctx.db, m.buyerId, m.shopId);
      if (!m.nextOrderAt || m.nextOrderAt < nowIso(ctx)) patch.nextOrderAt = addMs(nowIso(ctx), (REMINDER_LEAD_DAYS + 1) * DAY);
    }
    update(ctx.db, 'mandates', id, patch);
    const after = mandateById(ctx.db, id)!;
    if (action === 'accept') {
      logEvent(ctx, 'buyer', 'mandate.accepted', `Поручение создано (${buyer.name}): до ${rub(after.budgetPerOrder)} за раз, до ${rub(after.budgetPerMonth)} в месяц`, {}, r);
      const items = after.items.map((i) => `${productById(ctx.db, i.productId)?.title ?? 'Товар'} × ${i.qty}`).join(', ');
      await tellShop(ctx, shopById(ctx.db, after.shopId)!, `Новое поручение: ${buyer.name} — ${items}, каждые ~${after.intervalDays} дн., до ${rub(after.budgetPerOrder)} за раз. Следующий заказ — около ${ruDate(after.nextOrderAt!)}.`, [], r);
      if (ctx.config.demoMode)
        await tellBuyer(
          ctx,
          buyer,
          `Поручение создано: до ${rub(after.budgetPerOrder)} за раз, до ${rub(after.budgetPerMonth)} в месяц.\n` +
            `Шаг 3 из 3: за ${REMINDER_LEAD_DAYS} дня до заказа бот спросит «как запасы?». Показать это сейчас?`,
          [[{ text: 'Показать напоминание', data: `m:${id}:remind_now` }]],
          r,
        );
      else
        await tellBuyer(
          ctx,
          buyer,
          `Поручение создано: до ${rub(after.budgetPerOrder)} за раз, до ${rub(after.budgetPerMonth)} в месяц. Следующая доставка — около ${ruDate(after.nextOrderAt!)}; ` +
            `за ${REMINDER_LEAD_DAYS} дня спросим «как запасы?». Без вашего «Подтверждаю» не списываем.` +
            (after.paymentMethodId ? '' : ' Способ оплаты не сохранён — пришлём ссылку на оплату.'),
          [],
          r,
        );
    } else logEvent(ctx, 'buyer', 'mandate.edited', `Поручение изменено (${buyer.name})`, { budgetPerOrder: after.budgetPerOrder, budgetPerMonth: after.budgetPerMonth, items: !!patch.items }, r);
    if (patch.items) {
      // a planned, not yet reminded order follows the new basket
      for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE mandate_id = ? AND status = 'scheduled'`, id)) {
        const items = after.items.map((i) => ({ ...i, price: productById(ctx.db, i.productId)!.price }));
        update(ctx.db, 'orders', o.id, { items, total: sumItems(items) });
      }
    }
    return after;
  }

  const status = action === 'resume' ? 'active' : action === 'pause' ? 'paused' : 'cancelled';
  update(ctx.db, 'mandates', id, { status, nextOrderAt: status === 'cancelled' ? null : m.nextOrderAt });
  const what = { pause: 'Поручение на паузе', resume: 'Поручение возобновлено', cancel: 'Поручение отменено', decline: 'Предложение отклонено' }[action];
  logEvent(ctx, 'buyer', `mandate.${action}`, `${what} (${buyer.name})`, {}, r);
  if (status !== 'active') {
    // 376-FZ: after a refusal the saved method is not used again; nothing unpaid stays open
    for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE mandate_id = ? AND status IN ('scheduled','reminded','confirmed','stock_confirmed','failed','invoiced')`, id))
      moveOrder(ctx, o, 'cancel', { note: `mandate_${action}` });
  }
  if (action === 'cancel') await tellBuyer(ctx, buyer, 'Поручение отменено. Сохранённый способ оплаты по нему больше не используется.', [], r);
  if (action === 'pause') await tellBuyer(ctx, buyer, 'Поручение на паузе — ничего не привозим и не списываем. Возобновить можно в «Мои поручения».', [], r);
  return mandateById(ctx.db, id)!;
}

// ---------- planning & reminders ----------

export function planOrders(ctx: Ctx) {
  const now = nowIso(ctx);
  const due = many<MandateRow>(
    ctx.db,
    `SELECT * FROM mandates m WHERE status = 'active' AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.mandate_id = m.id AND o.status IN ${OPEN_ORDER})`,
  );
  for (const m of due) {
    let scheduledFor = m.nextOrderAt;
    if (!scheduledFor) {
      try {
        scheduledFor = planNextOrder(m, estimatesOf(ctx.db, m.buyerId, m.shopId), ctx.clock.now(), {
          products: productsOf(ctx.db, m.shopId),
          purchases: purchasesOf(ctx.db, m.buyerId, m.shopId),
        }).scheduledFor.toISOString();
      } catch {
        scheduledFor = addMs(now, m.intervalDays * DAY);
      }
    }
    if (scheduledFor < addMs(now, DAY)) scheduledFor = addMs(now, DAY);
    const items = m.items.map((i) => ({ ...i, price: productById(ctx.db, i.productId)?.price ?? 0 }));
    const id = newId();
    const res = insert(ctx.db, 'orders', { id, mandateId: m.id, shopId: m.shopId, buyerId: m.buyerId, items, total: sumItems(items), status: 'scheduled', scheduledFor, createdAt: now, updatedAt: now }, true);
    if (res.changes) logEvent(ctx, 'agent', 'order.planned', `Запланирован заказ по поручению на ${ruDate(scheduledFor)}: ${rub(sumItems(items))}`, { scheduledFor }, refs({ id, buyerId: m.buyerId, shopId: m.shopId }));
  }
}

/** Basket units of the mandate key → a rough estimate when history is missing (e.g. imported mandates). */
function estimateFor(ctx: Ctx, m: MandateRow): ConsumptionEstimate {
  const found = findEstimate(estimatesOf(ctx.db, m.buyerId, m.shopId), m);
  if (found) return found;
  const units = m.items.reduce((s, i) => {
    const p = productById(ctx.db, i.productId);
    return p ? s + unitsOf(p, i.qty) : s;
  }, 0);
  return { buyerId: m.buyerId, shopId: m.shopId, productKey: m.productKey, unitsPerDay: Math.max(units, 1) / Math.max(1, m.intervalDays), confidence: 0.3, basedOn: 0, updatedAt: nowIso(ctx) };
}

/** Out-of-stock lines get an AI substitute (same key, other pack); code recalculates how long it lasts. */
async function substituteMissing(ctx: Ctx, o: OrderRow, m: MandateRow): Promise<{ order: OrderRow; note: string }> {
  const catalog = productsOf(ctx.db, o.shopId);
  const notes: string[] = [];
  const items = [];
  for (const line of o.items) {
    const p = productById(ctx.db, line.productId);
    if (p?.inStock) {
      items.push({ ...line, price: p.price });
      continue;
    }
    const { result, source } = p ? await ctx.ports.ai.suggestSubstitute(p, catalog.filter((c) => c.inStock)) : { result: null, source: 'fallback' };
    const sub = result?.product;
    if (!p || !sub) {
      notes.push(`«${p?.title ?? 'Товар'}» нет в наличии, замены нет — убрали из заказа.`);
      continue;
    }
    items.push({ productId: sub.id, qty: line.qty, price: sub.price });
    let when = '';
    try {
      if (p.packSize && sub.packSize) {
        const days = recalcAfterSubstitution(estimateFor(ctx, m), p.packSize, sub.packSize, line.qty);
        when = ` — хватит примерно на ${days} дн., следующий заказ около ${ruDate(addMs(o.scheduledFor, days * DAY))}`;
      }
    } catch {
      /* different measures: no date promise */
    }
    notes.push(`Нет «${p.title}», есть «${sub.title}» за ${rub(sub.price)}${when}. ${result.reason}`.trim());
    logEvent(ctx, 'agent', 'order.substituted', `Нет «${p.title}» — ИИ предложил замену «${sub.title}», дату пересчитали по фасовке`, { packRatio: result.packRatio, source }, refs(o));
  }
  update(ctx.db, 'orders', o.id, { items, total: sumItems(items) });
  return { order: orderById(ctx.db, o.id)!, note: notes.join('\n') };
}

export async function sendReminder(ctx: Ctx, o: OrderRow, m: MandateRow, intro = 'Как запасы?') {
  const buyer = buyerById(ctx.db, o.buyerId)!;
  const over = o.total > m.budgetPerOrder ? `\nСумма выше бюджета ${rub(m.budgetPerOrder)} — после подтверждения пришлём ссылку на оплату.` : '';
  const hint = ctx.config.demoMode && !over ? '\nНажмите «Подтверждаю» — спишем по сохранённой карте.' : '\nБез подтверждения ничего не спишем.';
  await tellBuyer(ctx, buyer, `${intro} ${ruDate(o.scheduledFor)} привезём:\n${itemsText(ctx, o)}\nИтого ${rub(o.total)}.${over}${hint}`, reminderButtons(o), refs(o));
}

export async function sendReminders(ctx: Ctx) {
  const now = nowIso(ctx);
  const lead = REMINDER_LEAD_DAYS * DAY;
  for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE status = 'scheduled' AND scheduled_for <= ?`, addMs(now, lead))) {
    // overdue reminder (planned late, server was down): send now and give the buyer the full 3 days
    if (o.scheduledFor < addMs(now, lead - DAY / 4)) update(ctx.db, 'orders', o.id, { scheduledFor: addMs(now, lead) });
    await remindOrder(ctx, orderById(ctx.db, o.id)!);
  }
}

/** Reminder for one scheduled order: substitutes missing items, then «Как запасы?» with 5 buttons. */
export async function remindOrder(ctx: Ctx, order: OrderRow) {
  const now = nowIso(ctx);
  const m = mandateById(ctx.db, order.mandateId!)!;
  const sub = await substituteMissing(ctx, order, m);
  let o = sub.order;
  const buyer = buyerById(ctx.db, o.buyerId)!;
  if (!o.items.length) {
    moveOrder(ctx, o, 'skip', { note: 'nothing_in_stock' });
    update(ctx.db, 'mandates', m.id, { nextOrderAt: addMs(o.scheduledFor, m.intervalDays * DAY) });
    await tellBuyer(ctx, buyer, `${sub.note}\nВ этот раз везти нечего — ничего не списываем.`, [], refs(o));
    return;
  }
  o = moveOrder(ctx, o, 'remind', { remindedAt: now });
  logEvent(ctx, 'agent', 'order.reminded', `Напоминание за ${REMINDER_LEAD_DAYS} дня (${buyer.name}): «Как запасы?» — ${rub(o.total)}, 5 кнопок`, {}, refs(o));
  if (m.autoConfirm) {
    await tellBuyer(ctx, buyer, `Везём ${ruDate(o.scheduledFor)} на ${rub(o.total)} — вы включили «везите без вопросов».\n${itemsText(ctx, o)}`, [], refs(o));
    await orderAction(ctx, o.id, 'confirm', 'agent');
    return;
  }
  await sendReminder(ctx, o, m, sub.note ? `${sub.note}\nКак запасы?` : 'Как запасы?');
}

/**
 * DEMO_MODE «Показать напоминание сейчас»: the next order of THIS mandate gets its reminder now
 * (delivery in 3 days). The shared demo clock is not moved, so several people can try it at once.
 */
export async function remindNow(ctx: Ctx, mandateId: string) {
  if (!ctx.config.demoMode) throw new HttpError(403, 'Только в демо-режиме');
  const m = mandateById(ctx.db, mandateId);
  if (!m || m.status !== 'active') throw new HttpError(409, 'Сначала создайте поручение');
  const open = many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE mandate_id = ? AND status IN ${OPEN_ORDER}`, m.id)[0];
  if (open && open.status !== 'scheduled') throw new HttpError(409, 'Напоминание уже отправлено — ответьте на него');
  const scheduledFor = addMs(nowIso(ctx), REMINDER_LEAD_DAYS * DAY);
  if (open) update(ctx.db, 'orders', open.id, { scheduledFor, updatedAt: nowIso(ctx) });
  else {
    const now = nowIso(ctx);
    const items = m.items.map((i) => ({ ...i, price: productById(ctx.db, i.productId)?.price ?? 0 }));
    insert(ctx.db, 'orders', { id: newId(), mandateId: m.id, shopId: m.shopId, buyerId: m.buyerId, items, total: sumItems(items), status: 'scheduled', scheduledFor, createdAt: now, updatedAt: now });
  }
  const o = many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE mandate_id = ? AND status = 'scheduled'`, m.id)[0];
  logEvent(ctx, 'system', 'demo.remind_now', 'Демо: напоминание показано сразу (обычно — за 3 дня до доставки)', {}, refs(o));
  await remindOrder(ctx, o);
}

/** No answer → no charge; one more slot, then the cycle is skipped (core rule 5). */
export async function handleSilence(ctx: Ctx) {
  const now = ctx.clock.now();
  for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE status = 'reminded'`)) {
    const deadline = Math.max(Date.parse(o.scheduledFor) - ANSWER_DAYS * DAY, Date.parse(o.remindedAt ?? o.scheduledFor) + ANSWER_DAYS * DAY);
    if (now.getTime() < deadline) continue;
    const m = mandateById(ctx.db, o.mandateId!)!;
    const r = applyNoAnswer(o, m, now);
    saveCoreEvents(ctx, r.events, refs(o));
    update(ctx.db, 'mandates', m.id, { nextOrderAt: r.mandate.nextOrderAt });
    const buyer = buyerById(ctx.db, o.buyerId)!;
    if (r.order.status === 'skipped') {
      moveOrder(ctx, o, 'skip', { missedReminders: r.order.missedReminders, note: 'silence' });
      logEvent(ctx, 'agent', 'order.silence', `Второй раз нет ответа от покупателя (${buyer.name}) — цикл пропущен, ничего не списано`, {}, refs(o));
      await tellBuyer(ctx, buyer, `Ответа нет — пропускаем этот раз, ничего не списали. Следующий заказ — около ${ruDate(r.mandate.nextOrderAt!)}.`, [], refs(o));
    } else {
      update(ctx.db, 'orders', o.id, { missedReminders: r.order.missedReminders, scheduledFor: r.order.scheduledFor, remindedAt: now.toISOString(), updatedAt: now.toISOString() });
      logEvent(ctx, 'agent', 'order.silence', `Нет ответа от покупателя (${buyer.name}) — ничего не списали, предложили следующий слот`, {}, refs(o));
      await sendReminder(ctx, orderById(ctx.db, o.id)!, m, 'Не дождались ответа — ничего не списали и не повезли. Как запасы?');
    }
  }
}

// ---------- buyer answers ----------

export type OrderAction = ReminderAction | 'cancel' | 'refund' | 'retry' | 'new_card';

const ACTION_TITLE: Record<string, string> = { earlier: 'Раньше', postpone: 'Перенести', skip: 'Пропустить' };

export async function orderAction(
  ctx: Ctx,
  id: string,
  action: OrderAction,
  actor: 'buyer' | 'agent' = 'buyer',
  args: { amount?: number; days?: number; removeItems?: string[]; qtyChanges?: { item: string; qty?: number; delta?: number }[] } = {},
): Promise<OrderRow> {
  let o = orderById(ctx.db, id);
  if (!o) throw new HttpError(404, 'Заказ не найден');
  const buyer = buyerById(ctx.db, o.buyerId)!;
  const m = o.mandateId ? mandateById(ctx.db, o.mandateId) : undefined;

  if (action === 'confirm' || action === 'earlier' || action === 'postpone' || action === 'skip') {
    if (!m || !['scheduled', 'reminded'].includes(o.status)) throw new HttpError(409, 'На этот заказ уже ответили');
    const days = Number.isInteger(args.days) && args.days! > 0 && args.days! <= 60 ? args.days : undefined;
    const r = applyReminderAction(o, m, estimateFor(ctx, m), action, ctx.clock.now(), { postponeDays: days, earlierDays: days });
    saveCoreEvents(ctx, r.events, refs(o));
    saveEstimate(ctx.db, r.estimate);
    update(ctx.db, 'mandates', m.id, { intervalDays: r.mandate.intervalDays, nextOrderAt: r.mandate.nextOrderAt });
    if (action === 'confirm') {
      logEvent(ctx, actor, 'order.confirmed', `${buyer.name}: «Подтверждаю» — одно нажатие`, {}, refs(o));
      o = moveOrder(ctx, o, 'confirm');
      return processOrder(ctx, o);
    }
    const unit = r.estimate.productKey ? unitLabel(ctx, o) : '';
    const rate = `${r.estimate.unitsPerDay.toFixed(2)} ${unit}/день`;
    logEvent(ctx, actor, 'consumption.updated', `${buyer.name}: «${ACTION_TITLE[action]}» → расход пересчитан: ~${r.mandate.intervalDays} дн. на упаковку (${rate})`, { action, intervalDays: r.mandate.intervalDays, unitsPerDay: r.estimate.unitsPerDay }, refs(o));
    if (action === 'skip') {
      moveOrder(ctx, o, 'skip', { note: 'buyer_skip' });
      await tellBuyer(ctx, buyer, `Пропускаем. Учли, что расход меньше: теперь ~${r.mandate.intervalDays} дн. (${rate}). Следующий заказ — около ${ruDate(r.mandate.nextOrderAt!)}.`, [], refs(o));
    } else if (action === 'earlier') {
      update(ctx.db, 'orders', o.id, { scheduledFor: r.order.scheduledFor, remindedAt: nowIso(ctx), updatedAt: nowIso(ctx) });
      o = orderById(ctx.db, o.id)!;
      await tellBuyer(ctx, buyer, `Привезём раньше — ${ruDate(o.scheduledFor)}. Пересчитали расход: теперь ~${r.mandate.intervalDays} дн. на упаковку (${rate}). Подтверждаете ${rub(o.total)}?`, reminderButtons(o), refs(o));
    } else {
      o = moveOrder(ctx, o, 'reschedule', { scheduledFor: r.order.scheduledFor, remindedAt: null, missedReminders: 0 });
      await tellBuyer(ctx, buyer, `Перенесли на ${ruDate(o.scheduledFor)}. Расход поправили: ~${r.mandate.intervalDays} дн. (${rate}). Напомним за ${REMINDER_LEAD_DAYS} дня.`, [], refs(o));
    }
    return orderById(ctx.db, id)!;
  }

  switch (action) {
    case 'edit_cart':
      return editCart(ctx, o, args);
    case 'cancel_mandate':
      if (!m) throw new HttpError(409, 'Заказ не по поручению');
      await mandateAction(ctx, m.id, 'cancel');
      return orderById(ctx.db, id)!;
    case 'cancel':
      if (['paid', 'delivering'].includes(o.status)) return refund(ctx, o, o.total, 'Отмена заказа');
      if (!['scheduled', 'reminded', 'confirmed', 'stock_confirmed', 'failed', 'invoiced'].includes(o.status)) throw new HttpError(409, 'Заказ уже нельзя отменить');
      o = moveOrder(ctx, o, 'cancel', { note: 'buyer_cancel' });
      logEvent(ctx, actor, 'order.cancelled', `Заказ отменён покупателем (${buyer.name}) — ничего не списано`, {}, refs(o));
      await tellBuyer(ctx, buyer, 'Заказ отменён, ничего не списано.', [], refs(o));
      return o;
    case 'refund':
      return refund(ctx, o, args.amount ?? o.total, args.amount && args.amount < o.total ? 'Недовоз' : 'Возврат');
    case 'retry':
      if (o.status !== 'failed') throw new HttpError(409, 'Повторять нечего');
      logEvent(ctx, actor, 'charge.retry', `${buyer.name}: «Повторить списание»`, {}, refs(o));
      return charge(ctx, o);
    case 'new_card':
      return payWithNewCard(ctx, o);
  }
  throw new HttpError(400, 'Неизвестное действие');
}

const unitLabel = (ctx: Ctx, o: OrderRow) => {
  const p = productById(ctx.db, o.items[0]?.productId ?? '');
  return !p?.packSize ? 'шт' : p.packSize.unit === 'l' ? 'л' : p.packSize.unit === 'pcs' ? 'шт' : 'кг';
};

/** «Поправить корзину»: AI-parsed removals/quantities apply to this order; otherwise a link to the web. */
async function editCart(ctx: Ctx, o: OrderRow, args: { removeItems?: string[]; qtyChanges?: { item: string; qty?: number; delta?: number }[] }) {
  const buyer = buyerById(ctx.db, o.buyerId)!;
  const m = mandateById(ctx.db, o.mandateId ?? '');
  const has = (args.removeItems?.length ?? 0) + (args.qtyChanges?.length ?? 0) > 0;
  if (!has || !m || !['scheduled', 'reminded'].includes(o.status)) {
    await tellBuyer(ctx, buyer, 'Поправьте корзину по ссылке — дата и сумма пересчитаются.', [[{ text: 'Открыть поручения', url: `${ctx.config.publicUrl}/my` }]], refs(o));
    return o;
  }
  const t = (id: string) => title(ctx, id).toLowerCase();
  let items = o.items.filter((i) => !args.removeItems!.some((r) => t(i.productId).includes(r.toLowerCase()) || r.toLowerCase().includes(t(i.productId))));
  items = items.map((i) => {
    const c = args.qtyChanges?.find((q) => t(i.productId).includes(q.item.toLowerCase()) || q.item.toLowerCase().includes(t(i.productId)));
    const qty = c ? (c.qty ?? i.qty + (c.delta ?? 0)) : i.qty;
    return { ...i, qty: Math.max(1, Math.min(99, Math.round(qty))) };
  });
  if (!items.length) return orderAction(ctx, o.id, 'skip');
  update(ctx.db, 'orders', o.id, { items, total: sumItems(items), updatedAt: nowIso(ctx) });
  logEvent(ctx, 'buyer', 'order.cart_edited', `Корзина исправлена текстом (${buyer.name}) — сумма пересчитана`, {}, refs(o));
  const after = orderById(ctx.db, o.id)!;
  await sendReminder(ctx, after, m, 'Корзину поправили.');
  return after;
}

// ---------- stock ----------

/** confirmed → stock check → money. Safe to call on every tick. */
export async function processOrder(ctx: Ctx, o: OrderRow): Promise<OrderRow> {
  const shop = shopById(ctx.db, o.shopId)!;
  if (o.status === 'confirmed') {
    // DEMO_MODE: people trying the bot themselves do not wait for a shop owner's stock button
    const demoAuto = ctx.config.demoMode && buyerById(ctx.db, o.buyerId)?.telegramId != null;
    if (shop.stockMode === 'auto' || demoAuto) {
      // ponytail: stub МойСклад adapter = our catalog's in_stock flags; real sync via its API/webhooks later
      if (o.items.some((i) => !productById(ctx.db, i.productId)?.inStock)) {
        o = moveOrder(ctx, o, 'cancel', { note: 'out_of_stock' });
        await tellBuyer(ctx, buyerById(ctx.db, o.buyerId)!, 'Товара не оказалось на складе — заказ отменён, ничего не списано.', [], refs(o));
        return o;
      }
      o = moveOrder(ctx, o, 'stock_confirm');
      logEvent(ctx, 'system', 'stock.auto_confirmed', 'Наличие подтверждено автоматически (МойСклад)', {}, refs(o));
    } else if (!o.stockDeadlineAt) {
      const deadline = addMs(nowIso(ctx), STOCK_HOURS * 3_600_000);
      update(ctx.db, 'orders', o.id, { stockDeadlineAt: deadline });
      logEvent(ctx, 'agent', 'stock.requested', `Магазин подтверждает наличие вручную — ждём до ${ruDate(deadline)}`, {}, refs(o));
      await tellShop(
        ctx,
        shop,
        `Подтвердите наличие в течение ${STOCK_HOURS} ч:\n${itemsText(ctx, o)}\nИтого ${rub(o.total)}. Без подтверждения заказ отменится без списания.`,
        [[{ text: 'Есть, собираем', data: `s:${o.id}:ok` }, { text: 'Нет в наличии', data: `s:${o.id}:no` }]],
        refs(o),
      );
      return orderById(ctx.db, o.id)!;
    } else if (o.stockDeadlineAt <= nowIso(ctx)) {
      o = moveOrder(ctx, o, 'cancel', { note: 'stock_timeout' });
      logEvent(ctx, 'agent', 'stock.timeout', `Магазин не подтвердил наличие вовремя — заказ на ${rub(o.total)} отменён без списания`, { lostRevenue: o.total }, refs(o));
      await tellBuyer(ctx, buyerById(ctx.db, o.buyerId)!, 'Магазин не подтвердил наличие вовремя — заказ отменён, ничего не списано.', [], refs(o));
      await tellShop(ctx, shop, `Заказ на ${rub(o.total)} отменён: наличие не подтверждено вовремя. С МойСкладом подтверждение автоматическое.`, [], refs(o));
      return o;
    } else return o;
  }
  if (o.status === 'stock_confirmed' || (o.status === 'failed' && o.nextAttemptAt && o.nextAttemptAt <= nowIso(ctx))) return charge(ctx, o);
  return o;
}

export async function stockAnswer(ctx: Ctx, id: string, ok: boolean) {
  let o = orderById(ctx.db, id);
  if (!o || o.status !== 'confirmed') throw new HttpError(409, 'Заказ не ждёт подтверждения наличия');
  if (ok) {
    o = moveOrder(ctx, o, 'stock_confirm');
    logEvent(ctx, 'shop', 'stock.confirmed', 'Магазин подтвердил наличие: «Есть, собираем»', {}, refs(o));
    return processOrder(ctx, o);
  }
  for (const i of o.items) update(ctx.db, 'products', i.productId, { inStock: false });
  o = moveOrder(ctx, o, 'cancel', { note: 'out_of_stock' });
  logEvent(ctx, 'shop', 'stock.missing', 'Магазин: «Нет в наличии» — заказ отменён без списания', {}, refs(o));
  await tellBuyer(ctx, buyerById(ctx.db, o.buyerId)!, 'Магазин сообщил, что товара нет — заказ отменён, ничего не списано. В следующий раз предложим замену.', [], refs(o));
  return o;
}

/** ponytail: delivery is the shop's job; we mark it delivered 12 h after the scheduled date. */
export function markDelivered(ctx: Ctx) {
  const now = nowIso(ctx);
  const cutoff = addMs(now, -DAY / 2);
  for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE status = 'delivering' AND scheduled_for <= ? AND updated_at <= ?`, now, cutoff)) moveOrder(ctx, o, 'deliver');
}

