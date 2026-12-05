// Test fixtures only (excluded from the build).
import type { ConsumptionEstimate, Mandate, Order, Product, Purchase } from './types.js';

export const T0 = new Date('2026-11-01T09:00:00Z');
export const day = (n: number): Date => new Date(T0.getTime() + n * 86_400_000);

export const litter: Product = {
  id: 'litter-5kg', shopId: 'shop', sku: 'L5', title: 'Наполнитель комкующийся 5 кг',
  normalizedKey: 'litter', packSize: { value: 5, unit: 'kg' }, price: 142_000, inStock: true, category: 'pets',
};
export const litter10: Product = { ...litter, id: 'litter-10kg', sku: 'L10', title: 'Наполнитель комкующийся 10 кг', packSize: { value: 10, unit: 'kg' }, price: 260_000 };
export const food: Product = {
  id: 'food-400g', shopId: 'shop', sku: 'F4', title: 'Корм сухой 400 г',
  normalizedKey: 'food', packSize: { value: 400, unit: 'g' }, price: 45_000, inStock: true, category: 'pets',
};
export const toy: Product = { id: 'toy', shopId: 'shop', sku: 'T', title: 'Мышка', normalizedKey: 'toy', packSize: null, price: 20_000, inStock: true, category: 'pets' };
export const products = [litter, litter10, food, toy];

let seq = 0;
export function purchase(at: Date, items: [Product, number][], extra: Partial<Purchase> = {}): Purchase {
  const lines = items.map(([p, qty]) => ({ productId: p.id, qty, price: p.price }));
  return {
    id: `p${++seq}`, shopId: 'shop', buyerId: 'buyer', paymentId: `pay${seq}`, items: lines,
    total: lines.reduce((s, l) => s + l.price * l.qty, 0), paidAt: at.toISOString(), source: 'storefront', ...extra,
  };
}

export function estimate(unitsPerDay: number, productKey = 'litter'): ConsumptionEstimate {
  return { buyerId: 'buyer', shopId: 'shop', productKey, unitsPerDay, confidence: 0.8, basedOn: 3, updatedAt: T0.toISOString() };
}

export function mandate(extra: Partial<Mandate> = {}): Mandate {
  return {
    id: 'm1', shopId: 'shop', buyerId: 'buyer', productKey: 'litter', items: [{ productId: litter.id, qty: 2 }],
    budgetPerOrder: 300_000, budgetPerMonth: 600_000, paymentMethodId: 'pm_1', status: 'active',
    autoConfirm: false, nextOrderAt: day(20).toISOString(), createdAt: T0.toISOString(), intervalDays: 21, ...extra,
  };
}

export function order(extra: Partial<Order> = {}): Order {
  return {
    id: 'o1', mandateId: 'm1', shopId: 'shop', buyerId: 'buyer',
    items: [{ productId: litter.id, qty: 2, price: litter.price }], total: 2 * litter.price,
    status: 'reminded', scheduledFor: day(20).toISOString(), paymentId: null, invoiceId: null, refundId: null, receiptStatus: null,
    chargeRef: null, chargeStartedAt: null, remindedAt: day(17).toISOString(), stockDeadlineAt: null, ...extra,
  };
}
