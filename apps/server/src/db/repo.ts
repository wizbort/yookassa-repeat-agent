import { randomUUID } from 'node:crypto';
import type { SQLInputValue } from 'node:sqlite';
import type { Buyer, ConsumptionEstimate, EventLog, LineItem, Mandate, Order, Product, Purchase, Shop } from '@regulyar/core';
import type { Db } from './index.ts';

export const newId = () => randomUUID();

const JSON_COLS = new Set(['items', 'contact', 'pack_size', 'payload']);
const BOOL_COLS = new Set(['in_stock', 'auto_confirm', 'is_demo', 'hidden']);

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const camel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

function toCol(col: string, v: unknown): SQLInputValue {
  if (v === undefined || v === null) return null;
  if (JSON_COLS.has(col)) return JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v as SQLInputValue;
}

export function fromRow<T>(row: Record<string, unknown> | undefined): T | undefined {
  if (!row) return undefined;
  const out: Record<string, unknown> = {};
  for (const [col, v] of Object.entries(row))
    out[camel(col)] = JSON_COLS.has(col) && typeof v === 'string' ? JSON.parse(v) : BOOL_COLS.has(col) ? v === 1 : v;
  return out as T;
}

export function insert(db: Db, table: string, obj: object, orIgnore = false) {
  const cols = Object.keys(obj).map(snake);
  const vals = Object.entries(obj).map(([k, v]) => toCol(snake(k), v));
  return db.run(`INSERT ${orIgnore ? 'OR IGNORE ' : ''}INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...vals);
}

export function update(db: Db, table: string, id: string, patch: object) {
  const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
  if (!entries.length) return;
  const set = entries.map(([k]) => `${snake(k)} = ?`).join(', ');
  db.run(`UPDATE ${table} SET ${set} WHERE id = ?`, ...entries.map(([k, v]) => toCol(snake(k), v)), id);
}

export const one = <T>(db: Db, sql: string, ...args: SQLInputValue[]) => fromRow<T>(db.get(sql, ...args));
export const many = <T>(db: Db, sql: string, ...args: SQLInputValue[]) =>
  db.all<Record<string, unknown>>(sql, ...args).map((r) => fromRow<T>(r)!);

// Server-side extensions of the shared contract.
export type ShopRow = Shop & { ownerTelegramId: number | null; adminTokenHash: string; isDemo: boolean };
export type ProductRow = Product & { description: string; paymentSubject: string; vatCode: number | null; hidden?: boolean; sourceTitle?: string | null; imageUrl?: string | null };
export type MandateRow = Mandate & { explanation: string };
export type OrderRow = Order & {
  missedReminders: number;
  chargeAttempts: number;
  nextAttemptAt: string | null;
  failReason: string | null;
  confirmationUrl: string | null;
  returnUrl: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
};
export type EventRow = EventLog & { shopId: string | null; buyerId: string | null; orderId: string | null };

export const shopById = (db: Db, id: string) => one<ShopRow>(db, 'SELECT * FROM shops WHERE id = ?', id);
export const shopByInvite = (db: Db, code: string) => one<ShopRow>(db, 'SELECT * FROM shops WHERE invite_code = ?', code);
export const productsOf = (db: Db, shopId: string) =>
  many<ProductRow>(db, 'SELECT * FROM products WHERE shop_id = ? AND hidden = 0 ORDER BY category, title', shopId);
export const productById = (db: Db, id: string) => one<ProductRow>(db, 'SELECT * FROM products WHERE id = ?', id);
export const buyerById = (db: Db, id: string) => one<Buyer>(db, 'SELECT * FROM buyers WHERE id = ?', id);
export const buyerByTelegram = (db: Db, tg: number) => one<Buyer>(db, 'SELECT * FROM buyers WHERE telegram_id = ?', tg);
export const mandateById = (db: Db, id: string) => one<MandateRow>(db, 'SELECT * FROM mandates WHERE id = ?', id);
export const orderById = (db: Db, id: string) => one<OrderRow>(db, 'SELECT * FROM orders WHERE id = ?', id);
export const purchasesOf = (db: Db, buyerId: string, shopId: string) =>
  many<Purchase>(db, 'SELECT * FROM purchases WHERE buyer_id = ? AND shop_id = ? ORDER BY paid_at', buyerId, shopId);
export const estimatesOf = (db: Db, buyerId: string, shopId: string) =>
  many<ConsumptionEstimate>(db, 'SELECT * FROM estimates WHERE buyer_id = ? AND shop_id = ?', buyerId, shopId);
export const isMember = (db: Db, buyerId: string, shopId: string) =>
  !!db.get('SELECT 1 FROM memberships WHERE buyer_id = ? AND shop_id = ?', buyerId, shopId);

export function saveEstimate(db: Db, e: ConsumptionEstimate) {
  db.run(
    `INSERT INTO estimates (buyer_id, shop_id, product_key, units_per_day, confidence, based_on, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (buyer_id, shop_id, product_key) DO UPDATE SET
       units_per_day = excluded.units_per_day, confidence = excluded.confidence,
       based_on = excluded.based_on, updated_at = excluded.updated_at`,
    e.buyerId,
    e.shopId,
    e.productKey,
    e.unitsPerDay,
    e.confidence,
    e.basedOn,
    e.updatedAt,
  );
}

export const paymentMethodOf = (db: Db, buyerId: string, shopId: string) =>
  db.get<{ payment_method_id: string | null }>('SELECT payment_method_id FROM memberships WHERE buyer_id = ? AND shop_id = ?', buyerId, shopId)
    ?.payment_method_id ?? null;

export const savePaymentMethod = (db: Db, buyerId: string, shopId: string, pmId: string) =>
  db.run('UPDATE memberships SET payment_method_id = ? WHERE buyer_id = ? AND shop_id = ?', pmId, buyerId, shopId);

export function logPayment(
  db: Db,
  p: { id: string; kind: 'initial' | 'repeat' | 'invoice' | 'refund'; buyerId: string; shopId: string; orderId: string | null; amount: number; status: string; chargeRef?: string | null; createdAt: string },
) {
  db.run(
    `INSERT INTO payments (id, kind, shop_id, buyer_id, order_id, amount, status, charge_ref, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET status = excluded.status`,
    p.id,
    p.kind,
    p.shopId,
    p.buyerId,
    p.orderId,
    p.amount,
    p.status,
    p.chargeRef ?? null,
    p.createdAt,
  );
}

/** Orders that may still lead to money (one per mandate at a time). */
export const OPEN_ORDER = `('scheduled','reminded','confirmed','stock_confirmed','charging','failed','invoiced')`;

export const sumItems = (items: LineItem[]) => items.reduce((s, i) => s + i.price * i.qty, 0);
