import type { Buyer, EventLog, OrderEvent } from '@regulyar/core';
import { transition } from '@regulyar/core';
import type { Db } from './db/index.ts';
import { insert, newId, orderById, update, type OrderRow, type ShopRow } from './db/repo.ts';
import { isSimulatedCall, type Ports, type YooKassaClient } from './ports.ts';
import { decrypt, rub, type Clock } from './util.ts';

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
  /** where the web app lives (links in messages) */
  publicUrl: string;
  botUsername: string;
  /** separate Telegram bot for shop owners (onboarding + operational messages) */
  shopBotUsername: string;
  botToken: string;
  demoMode: boolean;
  /** used for demo shops seeded without their own token */
  defaultMcpToken: string;
  seedOutputPath: string;
  /** POST /api/demo/simulate rate limit */
  simulateCooldownMs: number;
}

export interface Ctx {
  db: Db;
  clock: Clock;
  ports: Ports;
  notifier: Notifier;
  config: Config;
}

export const nowIso = (ctx: Ctx) => ctx.clock.now().toISOString();

export type Refs = { shopId?: string | null; buyerId?: string | null; orderId?: string | null };

/**
 * Audit trail: every agent decision and money action. `title` is the Russian line the merchant
 * dashboard and the jury timeline show. Never put tokens, contacts or payment method ids here.
 */
export function logEvent(ctx: Ctx, actor: EventLog['actor'], type: string, title: string, payload: Record<string, unknown> = {}, refs: Refs = {}) {
  insert(ctx.db, 'events', {
    id: newId(),
    at: nowIso(ctx),
    actor,
    type,
    payload: title ? { title, ...payload } : payload,
    shopId: refs.shopId ?? null,
    buyerId: refs.buyerId ?? null,
    orderId: refs.orderId ?? null,
  });
}

/** Every message to a buyer is also an event, so the web inbox shows the same text and buttons. */
export async function tellBuyer(ctx: Ctx, buyer: Buyer, text: string, buttons: Button[][] = [], refs: Refs = {}) {
  logEvent(ctx, 'agent', 'message.buyer', '', { text, buttons }, { ...refs, buyerId: buyer.id });
  try {
    await ctx.notifier.buyer(buyer, text, buttons);
  } catch (e) {
    logEvent(ctx, 'system', 'message.failed', '', { error: String(e) }, { ...refs, buyerId: buyer.id });
  }
}

export async function tellShop(ctx: Ctx, shop: ShopRow, text: string, buttons: Button[][] = [], refs: Refs = {}) {
  logEvent(ctx, 'agent', 'message.shop', '', { text, buttons }, { ...refs, shopId: shop.id });
  try {
    await ctx.notifier.shop(shop, text, buttons);
  } catch (e) {
    logEvent(ctx, 'system', 'message.failed', '', { error: String(e) }, { ...refs, shopId: shop.id });
  }
}

export function shopToken(ctx: Ctx, shop: ShopRow): string {
  try {
    return decrypt(shop.mcpToken, ctx.config.appSecret) || (shop.isDemo ? ctx.config.defaultMcpToken : '');
  } catch {
    return '';
  }
}

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

function summarize(args: Record<string, unknown> | string | undefined): string {
  if (!args || typeof args === 'string') return args ? `id ${String(args).slice(0, 8)}…` : '';
  const parts: string[] = [];
  if (typeof args.amount === 'number') parts.push(rub(args.amount));
  if (args.paymentMethodId) parts.push('сохранённый способ оплаты');
  if (args.savePaymentMethod) parts.push('с сохранением способа оплаты');
  if (args.receipt) parts.push('чек 54-ФЗ');
  if (args.paymentId) parts.push(`платёж ${String(args.paymentId).slice(0, 8)}…`);
  if (args.refundId) parts.push(`возврат ${String(args.refundId).slice(0, 8)}…`);
  return parts.join(', ');
}

/** The shop's YooKassa client; every MCP call lands in the audit trail (tool, short args, status). */
export function yk(ctx: Ctx, shop: ShopRow, refs: Refs = {}): YooKassaClient {
  const token = shopToken(ctx, shop) || null;
  const client = ctx.ports.yookassa(token);
  const real = ctx.ports.isLive(token);
  return new Proxy(client, {
    get(target, name: string) {
      const fn = (target as Record<string, unknown>)[name];
      if (typeof fn !== 'function') return fn;
      return async (...args: unknown[]) => {
        const tool = snake(name);
        const a0 = args[0] as { amount?: unknown } | undefined;
        const amount = a0 && typeof a0 === 'object' && typeof a0.amount === 'number' ? a0.amount : undefined;
        const base = { tool, args: summarize(args[0] as Record<string, unknown>), amount, real: real && !isSimulatedCall(args[0]) };
        try {
          const r = (await fn.apply(target, args)) as { id?: string; status?: string; items?: { status?: string }[] };
          const status = r?.status ?? (r?.items ? r.items[0]?.status ?? 'нет записей' : 'ok');
          logEvent(ctx, 'system', 'mcp.call', '', { ...base, status, id: r?.id, receiptStatus: tool === 'get_receipts' ? (r?.items?.[0]?.status ?? null) : undefined }, { ...refs, shopId: shop.id });
          return r;
        } catch (e) {
          logEvent(ctx, 'system', 'mcp.call', '', { ...base, status: 'error', error: String((e as Error).message ?? e).slice(0, 300) }, { ...refs, shopId: shop.id });
          throw e;
        }
      };
    },
  });
}

/** Moves an order through the core state machine and persists the patch. */
export function moveOrder(ctx: Ctx, order: OrderRow, event: OrderEvent, patch: Partial<OrderRow> = {}): OrderRow {
  const { status } = transition(order, event);
  update(ctx.db, 'orders', order.id, { ...patch, status, updatedAt: nowIso(ctx) });
  logEvent(ctx, 'system', 'order.status', '', { from: order.status, to: status, event }, { orderId: order.id, buyerId: order.buyerId, shopId: order.shopId });
  return orderById(ctx.db, order.id)!;
}

/** Core reminder/no-answer results come with their own audit events. */
export function saveCoreEvents(ctx: Ctx, events: EventLog[], refs: Refs) {
  for (const e of events) logEvent(ctx, e.actor, `core.${e.type}`, '', e.payload, refs);
}
