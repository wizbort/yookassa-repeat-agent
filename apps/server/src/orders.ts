// Purchases, consumption estimates, mandate offers, storefront checkout, payment settlement.
import type { Buyer, LineItem, Purchase } from '@regulyar/core';
import { buildOffer, duration, estimateConsumption, findEstimate, monthToDateSpent, planNextOrder, shouldOfferMandate } from '@regulyar/core';
import { buildReceipt } from '@regulyar/yookassa';
import { logEvent, moveOrder, nowIso, tellBuyer, tellShop, yk, type Ctx } from './ctx.ts';
import {
  buyerById,
  estimatesOf,
  insert,
  logPayment,
  many,
  mandateById,
  newId,
  one,
  orderById,
  productById,
  productsOf,
  purchasesOf,
  saveEstimate,
  savePaymentMethod,
  shopById,
  sumItems,
  update,
  type MandateRow,
  type OrderRow,
} from './db/repo.ts';
import { aiCached, aiFixture } from './aicache.ts';
import { HttpError } from './errors.ts';
import { hasContact, requireMember } from './shops.ts';
import { rub, ruDate } from './util.ts';

export const keysOf = (ctx: Ctx, items: { productId: string }[]) =>
  [...new Set(items.map((i) => productById(ctx.db, i.productId)?.normalizedKey).filter(Boolean) as string[])];

export function receiptFor(ctx: Ctx, order: { shopId: string; buyerId: string; items: LineItem[] }, items = order.items) {
  const shop = shopById(ctx.db, order.shopId)!;
  const buyer = buyerById(ctx.db, order.buyerId)!;
  if (!hasContact(buyer)) throw new HttpError(400, 'Нужен email или телефон покупателя для чека 54-ФЗ');
  return buildReceipt({
    taxSystemCode: shop.taxSystemCode,
    vatCode: shop.vatCode,
    customer: buyer.contact,
    items: items.map((i) => ({ title: productById(ctx.db, i.productId)?.title ?? 'Товар', price: i.price, qty: i.qty })),
  });
}

/** Recomputed from this shop's purchase history (core rule 1). */
export function refreshEstimates(ctx: Ctx, buyerId: string, shopId: string) {
  // ponytail: a purchase recomputes the rate from history, so «Раньше/Перенести» nudges last until the next purchase.
  const estimates = estimateConsumption(purchasesOf(ctx.db, buyerId, shopId), productsOf(ctx.db, shopId), ctx.clock.now());
  for (const e of estimates) saveEstimate(ctx.db, e);
  return estimates;
}

export function recordPurchase(ctx: Ctx, p: Omit<Purchase, 'id' | 'total'>): Purchase {
  const purchase: Purchase = { id: newId(), total: sumItems(p.items), ...p };
  insert(ctx.db, 'purchases', purchase);
  refreshEstimates(ctx, p.buyerId, p.shopId);
  return purchase;
}

/** The AI's offer text cut to whole sentences within ~200 chars; the question is the button. */
export function shortAiText(text: string, max = 200) {
  const sentences = text.replace(/\s*Создать поручение\?\s*$/, '').match(/[^.!?]+[.!?]+/g) ?? [text];
  let out = '';
  for (const s of sentences) {
    if ((out + s).trim().length > max && out) break;
    out += s;
  }
  return out.trim().slice(0, max + 40);
}

/** From the 2nd restock of a product key: propose a mandate for that key (core rule 2). */
export async function maybeOffer(ctx: Ctx, buyerId: string, shopId: string, demoIntro?: string): Promise<MandateRow | null> {
  const purchases = purchasesOf(ctx.db, buyerId, shopId);
  const last = purchases.at(-1);
  if (!last) return null;
  const products = productsOf(ctx.db, shopId);
  const estimates = estimatesOf(ctx.db, buyerId, shopId);
  for (const key of keysOf(ctx, last.items)) {
    if (one(ctx.db, 'SELECT id FROM mandates WHERE buyer_id = ? AND shop_id = ? AND product_key = ?', buyerId, shopId, key)) continue;
    if (!shouldOfferMandate(purchases, key, products)) continue;
    const estimate = findEstimate(estimates, { buyerId, shopId, productKey: key });
    if (!estimate) continue;
    const items = last.items.filter((i) => productById(ctx.db, i.productId)?.normalizedKey === key).map(({ productId, qty }) => ({ productId, qty }));
    const offer = buildOffer(estimate, items, products);
    const title = productById(ctx.db, items[0].productId)!.title;
    // the LLM gets AI_OFFER_TIMEOUT_MS (default 15 s, one retry, cached); slower or failed → the deterministic text
    const input = { productTitle: title, intervalDays: offer.intervalDays, budgetPerOrder: offer.budgetPerOrder, budgetPerMonth: offer.budgetPerMonth, basedOn: estimate.basedOn };
    // DEMO_MODE web-tour buyers never call the live LLM: the recorded real answer, else the code text
    const tourBuyer = demoIntro !== undefined && buyerById(ctx.db, buyerId)?.telegramId == null; // demoIntro: DEMO_MODE storefront payment
    const ai = tourBuyer
      ? await aiFixture<string>(ctx, 'explainOffer', input)
      : await aiCached(ctx, 'explainOffer', input, () => ctx.ports.ai.explainOffer(input), Number(process.env.AI_OFFER_TIMEOUT_MS) || 15_000);
    const { result: text, source } = ai ?? { result: offer.explanation, source: 'fallback' as const };
    const mandate: MandateRow = {
      id: newId(),
      shopId,
      buyerId,
      productKey: key,
      items: offer.items,
      budgetPerOrder: offer.budgetPerOrder,
      budgetPerMonth: offer.budgetPerMonth,
      paymentMethodId: null,
      status: 'proposed',
      autoConfirm: false,
      nextOrderAt: null,
      intervalDays: offer.intervalDays,
      explanation: text,
      createdAt: nowIso(ctx),
    };
    mandate.nextOrderAt = planNextOrder(mandate, estimates, ctx.clock.now(), { products, purchases }).scheduledFor.toISOString();
    insert(ctx.db, 'mandates', mandate);
    const buyer = buyerById(ctx.db, buyerId)!;
    logEvent(
      ctx,
      'agent',
      'mandate.offered',
      `Агент заметил регулярную покупку и предложил поручение (${buyer.name}): «${title}» каждые ~${offer.intervalDays} дн., до ${rub(offer.budgetPerOrder)} за раз`,
      { productKey: key, unitsPerDay: estimate.unitsPerDay, basedOn: estimate.basedOn, intervalDays: offer.intervalDays, budgetPerOrder: offer.budgetPerOrder, budgetPerMonth: offer.budgetPerMonth, textSource: source },
      { buyerId, shopId },
    );
    if (demoIntro)
      // DEMO_MODE: the bot is the instruction — ≤3 lines, one next action
      await tellBuyer(
        ctx,
        buyer,
        `${demoIntro}\n${source === 'llm' ? shortAiText(text) : `«${title}» вы берёте примерно раз в ${duration(offer.intervalDays)} — Регуляр предлагает поручение.`}\n` +
          `Поручение — разрешение привозить, когда заканчивается, в пределах бюджета (до ${rub(offer.budgetPerOrder)} за раз). Без вашего «да» ничего не спишется. Шаг 2 из 3.`,
        [[{ text: 'Создать поручение', data: `m:${mandate.id}:accept` }]],
        { shopId },
      );
    else
      await tellBuyer(
        ctx,
        buyer,
        `${text}\nПервая доставка — около ${ruDate(mandate.nextOrderAt)}.`,
        [[{ text: 'Создать поручение', data: `m:${mandate.id}:accept` }], [{ text: 'Изменить бюджет', data: `m:${mandate.id}:budget` }, { text: 'Не сейчас', data: `m:${mandate.id}:decline` }]],
        { shopId },
      );
    return mandate;
  }
  return null;
}

export async function checkout(ctx: Ctx, buyer: Buyer, input: { shopId: string; items: unknown; returnUrl?: string }) {
  requireMember(ctx, buyer.id, input.shopId);
  if (!hasContact(buyer)) throw new HttpError(400, 'Укажите email или телефон — на него придёт чек 54-ФЗ');
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > 50) throw new HttpError(400, 'Корзина пуста');
  const items: LineItem[] = input.items.map((i: { productId?: unknown; qty?: unknown }) => {
    const p = typeof i?.productId === 'string' ? productById(ctx.db, i.productId) : undefined;
    if (!p || p.shopId !== input.shopId || p.hidden) throw new HttpError(400, 'Товар не найден');
    if (!p.inStock) throw new HttpError(409, `«${p.title}» нет в наличии`);
    if (!Number.isInteger(i.qty) || (i.qty as number) < 1 || (i.qty as number) > 99) throw new HttpError(400, 'Количество: от 1 до 99');
    return { productId: p.id, qty: i.qty as number, price: p.price };
  });
  const now = nowIso(ctx);
  const order = {
    id: newId(),
    mandateId: null,
    shopId: input.shopId,
    buyerId: buyer.id,
    items,
    total: sumItems(items),
    status: 'invoiced' as const,
    scheduledFor: now,
    returnUrl: typeof input.returnUrl === 'string' && /^https?:\/\//.test(input.returnUrl) ? input.returnUrl : null,
    note: 'storefront',
    createdAt: now,
    updatedAt: now,
  };
  const receipt = receiptFor(ctx, order);
  insert(ctx.db, 'orders', order);
  const shop = shopById(ctx.db, input.shopId)!;
  const refs = { orderId: order.id, buyerId: buyer.id, shopId: shop.id };
  const pay = await yk(ctx, shop, refs).createPayment({ amount: order.total, description: `Заказ в «${shop.name}»`.slice(0, 128), receipt, savePaymentMethod: 'required' });
  update(ctx.db, 'orders', order.id, { paymentId: pay.id, confirmationUrl: pay.confirmationUrl ?? null });
  logPayment(ctx.db, { id: pay.id, kind: 'initial', buyerId: buyer.id, shopId: shop.id, orderId: order.id, amount: order.total, status: pay.status, createdAt: now });
  logEvent(ctx, 'buyer', 'storefront.checkout', `Заказ на витрине на ${rub(order.total)} (${buyer.name}) — оплата с сохранением способа оплаты`, { total: order.total }, refs);
  if (pay.status === 'succeeded') await settlePaid(ctx, orderById(ctx.db, order.id)!, pay);
  return { orderId: order.id, paymentId: pay.id, confirmationUrl: pay.confirmationUrl ?? null };
}

/** Money arrived: purchase, saved method, estimates, next order or an offer, hand-off to delivery. */
export async function settlePaid(ctx: Ctx, order: OrderRow, pay: { id: string; paymentMethodId?: string }) {
  if (!['invoiced', 'charging'].includes(order.status)) return order;
  const now = nowIso(ctx);
  const refs = { orderId: order.id, buyerId: order.buyerId, shopId: order.shopId };
  order = moveOrder(ctx, order, 'pay', { paymentId: pay.id, receiptStatus: 'pending', failReason: null, nextAttemptAt: null });
  ctx.db.run(`UPDATE payments SET status = 'succeeded' WHERE id IN (?, ?)`, pay.id, order.invoiceId ?? '');
  if (pay.paymentMethodId) {
    savePaymentMethod(ctx.db, order.buyerId, order.shopId, pay.paymentMethodId);
    // a newly linked card replaces the old one in this buyer's live mandates at this shop
    ctx.db.run(`UPDATE mandates SET payment_method_id = ? WHERE buyer_id = ? AND shop_id = ? AND status IN ('active','paused','proposed')`, pay.paymentMethodId, order.buyerId, order.shopId);
  }
  recordPurchase(ctx, { shopId: order.shopId, buyerId: order.buyerId, paymentId: pay.id, items: order.items, paidAt: now, source: order.mandateId ? 'mandate' : 'storefront' });
  const buyer = buyerById(ctx.db, order.buyerId)!;
  const shop = shopById(ctx.db, order.shopId)!;
  logEvent(ctx, 'agent', 'payment.succeeded', order.mandateId ? `Списано ${rub(order.total)} по сохранённому способу оплаты с чеком 54-ФЗ` : `Оплачено ${rub(order.total)} (${buyer.name}), способ оплаты сохранён`, { amount: order.total }, refs);
  if (order.mandateId) planAfterDelivery(ctx, mandateById(ctx.db, order.mandateId)!, order);
  const to = 'email' in buyer.contact ? buyer.contact.email : '+' + buyer.contact.phone;
  const demo = ctx.config.demoMode;
  if (order.mandateId)
    await tellBuyer(
      ctx,
      buyer,
      demo
        ? `Готово: списано ${rub(order.total)} сохранённой картой, чек отправлен на ${to}.\nМагазин уже видит заказ в кабинете: ${ctx.config.publicUrl}/shop/${shop.inviteCode === 'hvost' ? 'demo' : shop.id}`
        : `Списано ${rub(order.total)} сохранённой картой — по вашему «Подтверждаю», в пределах бюджета. Чек 54-ФЗ отправлен на ${to}. «${shop.name}» передаёт заказ в доставку.`,
      [],
      refs,
    );
  // DEMO_MODE: the storefront payment and the offer come as one message (offer below)
  else if (!demo) await tellBuyer(ctx, buyer, `Оплачено ${rub(order.total)} в «${shop.name}», карта сохранена для поручений. Чек 54-ФЗ отправлен на ${to}. Магазин передаёт заказ в доставку.`, [], refs);
  const lines = order.items.map((i) => `• ${productById(ctx.db, i.productId)?.title} × ${i.qty}`).join('\n');
  await tellShop(ctx, shop, `Оплаченный заказ на ${rub(order.total)} от ${buyer.name}:\n${lines}\nПередайте в доставку.`, [], refs);
  order = moveOrder(ctx, order, 'ship');
  if (!order.mandateId) {
    const offered = await maybeOffer(ctx, order.buyerId, order.shopId, demo ? `Оплата ${rub(order.total)} прошла, карта сохранена, чек отправлен на ${to}.` : undefined);
    if (demo && !offered) await tellBuyer(ctx, buyer, `Оплата ${rub(order.total)} прошла, чек отправлен на ${to}. Спасибо!`, [], refs);
  }
  return order;
}

/** After a mandate delivery: substituted items become the mandate basket; schedule the next cycle. */
export function planAfterDelivery(ctx: Ctx, mandate: MandateRow, order: OrderRow) {
  const items = order.items.map(({ productId, qty }) => ({ productId, qty }));
  const m = { ...mandate, items };
  let nextOrderAt: string | null = null;
  try {
    nextOrderAt = planNextOrder(m, estimatesOf(ctx.db, order.buyerId, order.shopId), ctx.clock.now(), {
      products: productsOf(ctx.db, order.shopId),
      purchases: purchasesOf(ctx.db, order.buyerId, order.shopId),
    }).scheduledFor.toISOString();
  } catch {
    nextOrderAt = new Date(ctx.clock.now().getTime() + mandate.intervalDays * 86_400_000).toISOString();
  }
  update(ctx.db, 'mandates', mandate.id, { items, nextOrderAt });
  logEvent(ctx, 'agent', 'mandate.planned', `Следующая доставка — около ${ruDate(nextOrderAt)}`, { nextOrderAt }, { buyerId: order.buyerId, shopId: order.shopId });
}

/** Paid minus refunded in the current Moscow month, for this mandate's orders. */
export function monthToDate(ctx: Ctx, mandateId: string) {
  const rows = many<{ kind: string; amount: number; createdAt: string }>(
    ctx.db,
    `SELECT p.kind, p.amount, p.created_at FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.mandate_id = ? AND p.status = 'succeeded'`,
    mandateId,
  );
  return monthToDateSpent(rows.map((r) => ({ kind: r.kind === 'refund' ? 'refund' : 'paid', amount: r.amount, at: r.createdAt })), ctx.clock.now());
}
