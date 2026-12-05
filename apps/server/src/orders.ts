// Purchases, consumption estimates, mandate offers, storefront checkout, payment settlement.
import type { LineItem, PackSize, Purchase } from '@regulyar/core';
import { logEvent, moveOrder, nowIso, tellBuyer, tellShop, yk, type Ctx } from './ctx.ts';
import {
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
  purchasesOf,
  saveEstimate,
  savePaymentMethod,
  shopById,
  sumItems,
  update,
  type MandateRow,
  type OrderRow,
  type ProductRow,
} from './db/repo.ts';
import type { PaymentInfo } from './ports.ts';
import { HttpError, requireMember } from './shops.ts';
import { addDays, rub, ruDate } from './util.ts';

export const packBase = (p: PackSize | null) => (!p ? 1 : p.unit === 'g' ? p.value / 1000 : p.value);
export const unitLabel = (p: PackSize | null) => (!p ? 'шт' : p.unit === 'g' || p.unit === 'kg' ? 'кг' : p.unit === 'l' ? 'л' : 'шт');

/** Units of a product key in a set of lines, in base units (kg / l / pcs). */
export function unitsOfKey(ctx: Ctx, items: { productId: string; qty: number }[], key: string) {
  let units = 0;
  for (const i of items) {
    const p = productById(ctx.db, i.productId);
    if (p?.normalizedKey === key) units += i.qty * packBase(p.packSize);
  }
  return units;
}

export function keysOf(ctx: Ctx, items: { productId: string }[]) {
  return [...new Set(items.map((i) => productById(ctx.db, i.productId)?.normalizedKey).filter(Boolean) as string[])];
}

export function receiptFor(ctx: Ctx, order: { shopId: string; buyerId: string; items: LineItem[] }, items = order.items) {
  const shop = shopById(ctx.db, order.shopId)!;
  const buyer = buyerById(ctx.db, order.buyerId)!;
  if (!buyer.contact.email && !buyer.contact.phone) throw new HttpError(400, 'Нужен email или телефон покупателя для чека 54-ФЗ');
  return ctx.ports.yookassa.buildReceipt({
    contact: buyer.contact,
    taxSystemCode: shop.taxSystemCode,
    vatCode: shop.vatCode,
    items: items.map((i) => ({ title: productById(ctx.db, i.productId)?.title ?? 'Товар', qty: i.qty, price: i.price })),
  });
}

export function refreshEstimate(ctx: Ctx, buyerId: string, shopId: string, key: string) {
  const history = purchasesOf(ctx.db, buyerId, shopId)
    .map((p) => ({ at: p.paidAt, units: unitsOfKey(ctx, p.items, key) }))
    .filter((h) => h.units > 0);
  const est = ctx.ports.core.estimateConsumption({
    buyerId,
    productKey: key,
    history,
    prev: estimateOf(ctx.db, buyerId, shopId, key) ?? null,
    now: nowIso(ctx),
  });
  if (est) saveEstimate(ctx.db, shopId, est);
  return est;
}

export function recordPurchase(ctx: Ctx, p: Omit<Purchase, 'id' | 'total'>): Purchase {
  const purchase: Purchase = { id: newId('u'), total: sumItems(p.items), ...p };
  insert(ctx.db, 'purchases', purchase);
  for (const key of keysOf(ctx, p.items)) refreshEstimate(ctx, p.buyerId, p.shopId, key);
  return purchase;
}

const liveMandate = (ctx: Ctx, buyerId: string, shopId: string) =>
  one<MandateRow>(
    ctx.db,
    `SELECT * FROM mandates WHERE buyer_id = ? AND shop_id = ? AND status IN ('proposed','active','paused')`,
    buyerId,
    shopId,
  );

/** After the 2nd purchase of the same product key: propose a mandate (core rule 2). */
export async function maybeOffer(ctx: Ctx, buyerId: string, shopId: string): Promise<MandateRow | null> {
  if (liveMandate(ctx, buyerId, shopId)) return null;
  const purchases = purchasesOf(ctx.db, buyerId, shopId);
  if (!purchases.length) return null;
  const last = purchases[purchases.length - 1];
  for (const key of keysOf(ctx, last.items)) {
    const count = purchases.filter((p) => unitsOfKey(ctx, p.items, key) > 0).length;
    if (!ctx.ports.core.shouldOfferMandate({ purchasesOfKey: count, hasMandate: false })) continue;
    const estimate = estimateOf(ctx.db, buyerId, shopId, key) ?? refreshEstimate(ctx, buyerId, shopId, key);
    if (!estimate) continue;
    const items = last.items.filter((i) => productById(ctx.db, i.productId)?.normalizedKey === key);
    // reprice from the current catalog
    const priced = items.map((i) => ({ ...i, price: productById(ctx.db, i.productId)?.price ?? i.price }));
    const offer = ctx.ports.core.buildOffer({ estimate, items: priced, lastPurchaseAt: last.paidAt, lastUnits: unitsOfKey(ctx, items, key) });
    const soonest = addDays(nowIso(ctx), 1);
    if (offer.nextOrderAt < soonest) offer.nextOrderAt = soonest;
    const title = productById(ctx.db, items[0].productId)?.title ?? 'Товар';
    const { result: text, source } = await ctx.ports.ai.explainOffer({
      title,
      intervalDays: offer.intervalDays,
      basedOn: estimate.basedOn,
      budgetPerOrder: offer.budgetPerOrder,
      budgetPerMonth: offer.budgetPerMonth,
    });
    const mandate: MandateRow = {
      id: newId('m'),
      shopId,
      buyerId,
      items: items.map(({ productId, qty }) => ({ productId, qty })),
      budgetPerOrder: offer.budgetPerOrder,
      budgetPerMonth: offer.budgetPerMonth,
      paymentMethodId: null,
      status: 'proposed',
      autoConfirm: false,
      nextOrderAt: offer.nextOrderAt,
      intervalDays: offer.intervalDays,
      explanation: text,
      createdAt: nowIso(ctx),
    };
    insert(ctx.db, 'mandates', mandate);
    logEvent(
      ctx,
      'agent',
      'mandate.offered',
      { key, unitsPerDay: estimate.unitsPerDay, basedOn: estimate.basedOn, intervalDays: offer.intervalDays, nextOrderAt: offer.nextOrderAt, budgetPerOrder: offer.budgetPerOrder, budgetPerMonth: offer.budgetPerMonth, textSource: source },
      { buyerId, shopId },
    );
    const buyer = buyerById(ctx.db, buyerId)!;
    await tellBuyer(
      ctx,
      buyer,
      `${text}\nПервая доставка — около ${ruDate(offer.nextOrderAt)}.`,
      [[{ text: 'Создать поручение', data: `m:${mandate.id}:accept` }], [{ text: 'Изменить бюджет', data: `m:${mandate.id}:budget` }, { text: 'Не сейчас', data: `m:${mandate.id}:decline` }]],
      { shopId },
    );
    return mandate;
  }
  return null;
}

export async function checkout(ctx: Ctx, input: { buyerId: string; shopId: string; items: { productId: string; qty: number }[]; returnUrl?: string }) {
  const buyer = buyerById(ctx.db, input.buyerId);
  if (!buyer) throw new HttpError(404, 'Покупатель не найден');
  requireMember(ctx, buyer.id, input.shopId);
  if (!Array.isArray(input.items) || !input.items.length) throw new HttpError(400, 'Корзина пуста');
  const items: LineItem[] = input.items.map((i) => {
    const p = productById(ctx.db, i.productId);
    if (!p || p.shopId !== input.shopId) throw new HttpError(400, `Товар ${i.productId} не найден`);
    if (!p.inStock) throw new HttpError(409, `«${p.title}» нет в наличии`);
    if (!Number.isInteger(i.qty) || i.qty < 1 || i.qty > 99) throw new HttpError(400, 'Количество: от 1 до 99');
    return { productId: p.id, qty: i.qty, price: p.price };
  });
  const now = nowIso(ctx);
  const order: OrderRow = {
    id: newId('o'),
    mandateId: null,
    shopId: input.shopId,
    buyerId: buyer.id,
    items,
    total: sumItems(items),
    status: 'invoiced',
    scheduledFor: now,
    paymentId: null,
    invoiceId: null,
    refundId: null,
    receiptStatus: null,
    confirmationUrl: null,
    remindedAt: null,
    silences: 0,
    stockDeadline: null,
    chargeAttempts: 0,
    nextAttemptAt: null,
    failReason: null,
    note: 'storefront',
    createdAt: now,
    updatedAt: now,
  };
  const receipt = receiptFor(ctx, order);
  insert(ctx.db, 'orders', order);
  const shop = shopById(ctx.db, input.shopId)!;
  const pay = await yk(ctx, shop).createPayment({
    amount: order.total,
    description: `Заказ в «${shop.name}»`.slice(0, 128),
    receipt,
    savePaymentMethod: true,
    returnUrl: input.returnUrl ?? `${ctx.config.publicUrl}/shop/${shop.id}?paid=${order.id}`,
  });
  update(ctx.db, 'orders', order.id, { paymentId: pay.id, confirmationUrl: pay.confirmationUrl ?? null });
  logPayment(ctx.db, { id: pay.id, kind: 'payment', buyerId: buyer.id, shopId: shop.id, orderId: order.id, amount: order.total, status: pay.status, createdAt: now });
  logEvent(ctx, 'buyer', 'storefront.checkout', { total: order.total, paymentId: pay.id }, { orderId: order.id, buyerId: buyer.id, shopId: shop.id });
  if (pay.status === 'succeeded') await settlePaid(ctx, orderById(ctx.db, order.id)!, pay);
  return { order: orderById(ctx.db, order.id)!, confirmationUrl: pay.confirmationUrl ?? null };
}

/** The payment went through: purchase, saved method, estimates, next order or offer, delivery hand-off. */
export async function settlePaid(ctx: Ctx, order: OrderRow, pay: PaymentInfo) {
  if (order.status === 'paid') return order;
  const now = nowIso(ctx);
  order = moveOrder(ctx, order, 'pay_ok', { paymentId: pay.id, receiptStatus: 'pending', failReason: null });
  logPayment(ctx.db, { id: pay.id, kind: 'payment', buyerId: order.buyerId, shopId: order.shopId, orderId: order.id, amount: order.total, status: 'succeeded', paymentMethodId: pay.paymentMethodId, createdAt: now });
  if (pay.paymentMethodId) {
    savePaymentMethod(ctx.db, order.buyerId, order.shopId, pay.paymentMethodId, now);
    // a newly linked card replaces the old one in live mandates
    ctx.db.run(
      `UPDATE mandates SET payment_method_id = ? WHERE buyer_id = ? AND shop_id = ? AND status IN ('active','paused','proposed')`,
      pay.paymentMethodId,
      order.buyerId,
      order.shopId,
    );
  }
  recordPurchase(ctx, {
    shopId: order.shopId,
    buyerId: order.buyerId,
    paymentId: pay.id,
    items: order.items,
    paidAt: now,
    source: order.mandateId ? 'mandate' : 'storefront',
  });
  const buyer = buyerById(ctx.db, order.buyerId)!;
  const shop = shopById(ctx.db, order.shopId)!;
  logEvent(ctx, 'agent', 'payment.succeeded', { amount: order.total, paymentId: pay.id, savedMethod: !!pay.paymentMethodId }, { orderId: order.id, buyerId: buyer.id, shopId: shop.id });

  if (order.mandateId) await planAfterDelivery(ctx, mandateById(ctx.db, order.mandateId)!, order);
  await tellBuyer(ctx, buyer, `Оплачено ${rub(order.total)} в «${shop.name}». Чек 54-ФЗ придёт на ${buyer.contact.email ?? buyer.contact.phone}. Магазин передаёт заказ в доставку.`, [], { orderId: order.id, shopId: shop.id });
  const lines = order.items.map((i) => `• ${productById(ctx.db, i.productId)?.title} × ${i.qty}`).join('\n');
  await tellShop(ctx, shop, `Новый оплаченный заказ на ${rub(order.total)} от ${buyer.name}:\n${lines}\nПередайте в доставку.`, [], { orderId: order.id, buyerId: buyer.id });
  order = moveOrder(ctx, order, 'ship');
  if (!order.mandateId) await maybeOffer(ctx, order.buyerId, order.shopId);
  return order;
}

/** After a mandate delivery: take over substituted items and schedule the next cycle. */
export async function planAfterDelivery(ctx: Ctx, mandate: MandateRow, order: OrderRow) {
  const items = order.items.map(({ productId, qty }) => ({ productId, qty }));
  const key = keysOf(ctx, items)[0];
  const est = key && (estimateOf(ctx.db, order.buyerId, order.shopId, key) ?? refreshEstimate(ctx, order.buyerId, order.shopId, key));
  if (!est) return;
  const plan = ctx.ports.core.planNextOrder({ estimate: est, lastPurchaseAt: order.scheduledFor, lastUnits: unitsOfKey(ctx, items, key) });
  update(ctx.db, 'mandates', mandate.id, { items, nextOrderAt: plan.nextOrderAt, intervalDays: plan.intervalDays });
  logEvent(ctx, 'agent', 'mandate.planned', { nextOrderAt: plan.nextOrderAt, intervalDays: plan.intervalDays, unitsPerDay: est.unitsPerDay }, { buyerId: order.buyerId, shopId: order.shopId });
}

export const monthToDate = (ctx: Ctx, buyerId: string, shopId: string) => {
  const d = ctx.clock.now();
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
  return ctx.db.get<{ s: number }>(
    `SELECT COALESCE(SUM(total),0) AS s FROM purchases WHERE buyer_id = ? AND shop_id = ? AND source = 'mandate' AND paid_at >= ?`,
    buyerId,
    shopId,
    start,
  )!.s;
};
