import type { Buyer, EventLog, OrderStatus } from '@regulyar/core';
import type { Db } from './db/index.ts';
import { insert, newId, orderById, update, type OrderRow, type ShopRow } from './db/repo.ts';
import type { OrderEvent, Ports, YooKassaClient } from './ports.ts';
import { decrypt, type Clock } from './util.ts';

export interface Button {
  text: string;
  /** callback data, see actions.ts: o:<orderId>:<action> · m:<mandateId>:<action> · s:<orderId>:ok|no */
  data?: string;
  url?: string;
}

export interface Notifier {
  buyer(buyer: Buyer, text: string, buttons?: Button[][]): Promise<void>;
  shop(shop: ShopRow, text: string, buttons?: Button[][]): Promise<void>;
}

export interface Config {
  appSecret: string;
  publicUrl: string;
  botUsername: string;
  demoMode: boolean;
  /** used for shops created without their own token (seed/demo) */
  defaultMcpToken: string;
  seedOutputPath: string;
}

export interface Ctx {
  db: Db;
  clock: Clock;
  ports: Ports;
  notifier: Notifier;
  config: Config;
}

export const nowIso = (ctx: Ctx) => ctx.clock.now().toISOString();

type Refs = { shopId?: string | null; buyerId?: string | null; orderId?: string | null };

export function logEvent(ctx: Ctx, actor: EventLog['actor'], type: string, payload: Record<string, unknown>, refs: Refs = {}) {
  insert(ctx.db, 'events', {
    id: newId('e'),
    at: nowIso(ctx),
    actor,
    type,
    payload,
    shopId: refs.shopId ?? null,
    buyerId: refs.buyerId ?? null,
    orderId: refs.orderId ?? null,
  });
}

/**
 * Every message to a buyer is also an event, so the web app can show the same
 * text and buttons when Telegram is unavailable (GET /api/buyers/:id/inbox).
 */
export async function tellBuyer(ctx: Ctx, buyer: Buyer, text: string, buttons: Button[][] = [], refs: Refs = {}) {
  logEvent(ctx, 'agent', 'message.buyer', { text, buttons }, { ...refs, buyerId: buyer.id });
  try {
    await ctx.notifier.buyer(buyer, text, buttons);
  } catch (e) {
    logEvent(ctx, 'system', 'message.failed', { error: String(e) }, { ...refs, buyerId: buyer.id });
  }
}

export async function tellShop(ctx: Ctx, shop: ShopRow, text: string, buttons: Button[][] = [], refs: Refs = {}) {
  logEvent(ctx, 'agent', 'message.shop', { text, buttons }, { ...refs, shopId: shop.id });
  try {
    await ctx.notifier.shop(shop, text, buttons);
  } catch (e) {
    logEvent(ctx, 'system', 'message.failed', { error: String(e) }, { ...refs, shopId: shop.id });
  }
}

export function shopToken(ctx: Ctx, shop: ShopRow): string {
  try {
    return decrypt(shop.mcpToken, ctx.config.appSecret) || ctx.config.defaultMcpToken;
  } catch {
    return ctx.config.defaultMcpToken;
  }
}

export const yk = (ctx: Ctx, shop: ShopRow): YooKassaClient => ctx.ports.yookassa.client(shopToken(ctx, shop) || null);

/** Moves an order through the core state machine and persists the patch. */
export function moveOrder(ctx: Ctx, order: OrderRow, event: OrderEvent, patch: Partial<OrderRow> = {}): OrderRow {
  const status: OrderStatus = ctx.ports.core.transition(order.status, event);
  update(ctx.db, 'orders', order.id, { ...patch, status, updatedAt: nowIso(ctx) });
  logEvent(ctx, 'system', 'order.status', { from: order.status, to: status, event }, {
    orderId: order.id,
    buyerId: order.buyerId,
    shopId: order.shopId,
  });
  return orderById(ctx.db, order.id)!;
}

export const publicShop = ({ mcpToken, ...s }: ShopRow) => ({ ...s, hasToken: !!mcpToken });
