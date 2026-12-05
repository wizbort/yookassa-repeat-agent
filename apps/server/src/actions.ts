// One dispatcher for button presses and free-text replies, used by the bot and by the web app
// (POST /api/actions), so both channels behave the same.
import { logEvent, type Ctx } from './ctx.ts';
import { buyerById, mandateById, many, orderById, productById, shopById, type OrderRow } from './db/repo.ts';
import { mandateAction, orderAction, stockAnswer, type OrderAction } from './flow.ts';
import { HttpError } from './shops.ts';
import { ruDate } from './util.ts';

const ORDER_ACTIONS = new Set(['confirm', 'earlier', 'postpone', 'skip', 'edit_cart', 'cancel_mandate', 'cancel', 'refund', 'retry', 'new_card']);
const MANDATE_ACTIONS = new Set(['accept', 'pause', 'resume', 'cancel', 'decline']);

export type Actor = { buyerId?: string; shopOwnerTelegramId?: number };

/** Returns a short text acknowledgement; throws HttpError on a forbidden or stale action. */
export async function handleAction(ctx: Ctx, data: string, actor: Actor): Promise<string> {
  const [kind, id, action] = data.split(':');
  if (kind === 'o' && ORDER_ACTIONS.has(action)) {
    const o = orderById(ctx.db, id);
    if (!o || (actor.buyerId && o.buyerId !== actor.buyerId)) throw new HttpError(404, 'Заказ не найден');
    const after = await orderAction(ctx, id, action as OrderAction);
    return `Готово: ${after.status}`;
  }
  if (kind === 'm' && (MANDATE_ACTIONS.has(action) || action === 'budget')) {
    const m = mandateById(ctx.db, id);
    if (!m || (actor.buyerId && m.buyerId !== actor.buyerId)) throw new HttpError(404, 'Поручение не найдено');
    if (action === 'budget') return 'budget'; // channel asks for the numbers itself
    await mandateAction(ctx, id, action as 'accept');
    return action === 'decline' ? 'Хорошо, не будем предлагать.' : 'Готово';
  }
  if (kind === 's' && (action === 'ok' || action === 'no')) {
    const o = orderById(ctx.db, id);
    const shop = o && shopById(ctx.db, o.shopId);
    if (!o || !shop || (actor.shopOwnerTelegramId !== undefined && shop.ownerTelegramId !== actor.shopOwnerTelegramId))
      throw new HttpError(404, 'Заказ не найден');
    await stockAnswer(ctx, id, action === 'ok');
    return action === 'ok' ? 'Спасибо, списываем и передаём в доставку.' : 'Отменили заказ без списания.';
  }
  throw new HttpError(400, 'Неизвестная кнопка');
}

/** The order a free-text reply most likely refers to: the buyer's latest open reminder. */
export const openReminder = (ctx: Ctx, buyerId: string) =>
  many<OrderRow>(
    ctx.db,
    `SELECT * FROM orders WHERE buyer_id = ? AND status IN ('reminded','scheduled','failed') ORDER BY CASE status WHEN 'reminded' THEN 0 WHEN 'failed' THEN 1 ELSE 2 END, scheduled_for LIMIT 1`,
    buyerId,
  )[0];

/** Free text → AI intent → the same actions as the buttons (core rule 4). */
export async function handleText(ctx: Ctx, buyerId: string, text: string): Promise<string> {
  const buyer = buyerById(ctx.db, buyerId);
  if (!buyer) throw new HttpError(404, 'Покупатель не найден');
  const o = openReminder(ctx, buyerId);
  const items = o ? o.items.map((i) => productById(ctx.db, i.productId)?.title ?? '') : [];
  const { result, source } = await ctx.ports.ai.parseReply(text.slice(0, 500), { items, scheduledFor: o?.scheduledFor });
  logEvent(ctx, 'agent', 'reply.parsed', { intent: result.intent, source }, { buyerId, orderId: o?.id ?? null });
  if (!o || result.intent === 'other') {
    return o
      ? `Не понял ответ. Ближайший заказ — ${ruDate(o.scheduledFor)}: нажмите кнопку или напишите «подтверждаю», «раньше», «перенести», «пропустить».`
      : 'Сейчас нет заказов, ждущих ответа. Ваши поручения — в «Мои поручения».';
  }
  if (result.intent === 'refund') {
    const paid = many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE buyer_id = ? AND status IN ('paid','delivering','delivered') ORDER BY updated_at DESC LIMIT 1`, buyerId)[0];
    if (!paid) return 'Не нашёл оплаченного заказа для возврата.';
    return handleAction(ctx, `o:${paid.id}:refund`, { buyerId });
  }
  if (result.intent === 'confirm' && o.status === 'failed') return handleAction(ctx, `o:${o.id}:retry`, { buyerId });
  return handleAction(ctx, `o:${o.id}:${result.intent}`, { buyerId });
}
