// One dispatcher for button presses and free-text replies, used by the bot and the web inbox
// (POST /api/actions, POST /api/buyers/me/reply), so both channels behave the same.
import { logEvent, nowIso, type Ctx } from './ctx.ts';
import { buyerById, mandateById, many, orderById, productById, shopById, type OrderRow } from './db/repo.ts';
import { HttpError } from './errors.ts';
import { mandateAction, orderAction, remindNow, stockAnswer, type MandateCommand, type OrderAction } from './flow.ts';
import { ruDate } from './util.ts';

const ORDER_ACTIONS = new Set(['confirm', 'earlier', 'postpone', 'skip', 'edit_cart', 'cancel_mandate', 'cancel', 'refund', 'retry', 'new_card']);
const MANDATE_ACTIONS = new Set(['accept', 'pause', 'resume', 'cancel', 'decline']);

export type Actor = { buyerId?: string; shopOwnerTelegramId?: number; shopId?: string };

const DONE: Record<string, string> = {
  confirm: 'Подтверждено',
  earlier: 'Привезём раньше',
  postpone: 'Перенесли',
  skip: 'Пропускаем',
  cancel: 'Отменено',
  retry: 'Пробуем ещё раз',
  new_card: 'Ссылка на оплату отправлена',
  accept: 'Поручение создано',
  decline: 'Хорошо, не будем предлагать',
  pause: 'На паузе',
  resume: 'Возобновлено',
};

/** Returns a short acknowledgement; 'budget' means the channel should ask for the numbers. */
export async function handleAction(ctx: Ctx, data: string, actor: Actor): Promise<string> {
  const [kind, id, action] = data.split(':');
  if (kind === 'o' && ORDER_ACTIONS.has(action)) {
    const o = orderById(ctx.db, id);
    if (!o || o.buyerId !== actor.buyerId) throw new HttpError(404, 'Заказ не найден');
    await orderAction(ctx, id, action as OrderAction);
    return DONE[action] ?? 'Готово';
  }
  if (kind === 'm' && (MANDATE_ACTIONS.has(action) || action === 'budget' || action === 'remind_now')) {
    const m = mandateById(ctx.db, id);
    if (!m || m.buyerId !== actor.buyerId) throw new HttpError(404, 'Поручение не найдено');
    if (action === 'budget') return 'budget';
    if (action === 'remind_now') {
      await remindNow(ctx, id);
      return 'Напоминание отправлено';
    }
    await mandateAction(ctx, id, action as MandateCommand);
    return DONE[action] ?? 'Готово';
  }
  if (kind === 's' && (action === 'ok' || action === 'no')) {
    const o = orderById(ctx.db, id);
    const shop = o && shopById(ctx.db, o.shopId);
    const allowed = shop && ((actor.shopOwnerTelegramId !== undefined && shop.ownerTelegramId === actor.shopOwnerTelegramId) || actor.shopId === shop.id);
    if (!o || !allowed) throw new HttpError(404, 'Заказ не найден');
    await stockAnswer(ctx, id, action === 'ok');
    return action === 'ok' ? 'Спасибо! Списываем и передаём в доставку.' : 'Заказ отменён без списания.';
  }
  throw new HttpError(400, 'Неизвестная кнопка');
}

/** The order a free-text reply most likely refers to: the buyer's latest open reminder. */
export const openReminder = (ctx: Ctx, buyerId: string) =>
  many<OrderRow>(
    ctx.db,
    `SELECT * FROM orders WHERE buyer_id = ? AND status IN ('reminded','failed','scheduled')
     ORDER BY CASE status WHEN 'reminded' THEN 0 WHEN 'failed' THEN 1 ELSE 2 END, scheduled_for LIMIT 1`,
    buyerId,
  )[0];

/** Free text → AI intent → the same actions as the buttons (core rule 4). */
export async function handleText(ctx: Ctx, buyerId: string, text: string): Promise<string> {
  if (!buyerById(ctx.db, buyerId)) throw new HttpError(404, 'Покупатель не найден');
  const o = openReminder(ctx, buyerId);
  const items = o ? o.items.map((i) => productById(ctx.db, i.productId)?.title ?? '') : [];
  const { result, source } = await ctx.ports.ai.parseReply(text.slice(0, 500), { items, nextDate: o?.scheduledFor ?? nowIso(ctx), today: nowIso(ctx).slice(0, 10) });
  logEvent(ctx, 'agent', 'reply.parsed', `ИИ понял ответ «${text.slice(0, 60)}» как «${result.intent}»`, { intent: result.intent, source }, { buyerId, orderId: o?.id ?? null, shopId: o?.shopId ?? null });
  if (result.intent === 'refund') {
    const paid = many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE buyer_id = ? AND status IN ('paid','delivering','delivered') ORDER BY updated_at DESC LIMIT 1`, buyerId)[0];
    if (!paid) return 'Не нашёл оплаченного заказа для возврата.';
    await orderAction(ctx, paid.id, 'refund');
    return 'Оформили возврат.';
  }
  if (!o || result.intent === 'other') {
    return o
      ? `Не понял ответ. Ближайший заказ — ${ruDate(o.scheduledFor)}: нажмите кнопку или напишите «подтверждаю», «раньше», «перенести на 3 дня», «пропустить».`
      : 'Сейчас нет заказов, ждущих ответа. Поручения — в «Мои поручения».';
  }
  const intent = result.intent === 'confirm' && o.status === 'failed' ? 'retry' : result.intent;
  await orderAction(ctx, o.id, intent as OrderAction, 'buyer', result.args ?? {});
  return DONE[intent] ?? 'Готово';
}
