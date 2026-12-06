import type { Ctx, Notifier } from '../src/ctx.ts';
import { openDb } from '../src/db/index.ts';
import { many, one, type MandateRow, type OrderRow } from '../src/db/repo.ts';
import { createPorts } from '../src/ports.ts';
import { connectSecondShop, seedDemo } from '../src/seed.ts';
import { demoClock } from '../src/util.ts';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export function makeCtx(opts: { demoMode?: boolean } = {}) {
  const sent: { to: string; text: string; buttons?: unknown }[] = [];
  const notifier: Notifier = {
    buyer: async (b, text, buttons) => void sent.push({ to: b.name, text, buttons }),
    shop: async (s, text, buttons) => void sent.push({ to: s.name, text, buttons }),
  };
  const clock = demoClock(new Date('2026-12-06T06:00:00Z'));
  const ctx: Ctx = {
    db: openDb(':memory:'),
    clock,
    // no YooKassa token and no LLM key: offline stub + deterministic AI fallbacks
    ports: createPorts({}),
    notifier,
    config: {
      appSecret: 'test-secret',
      publicUrl: 'https://regulyar.test',
      botUsername: 'regulyar_bot',
      shopBotUsername: '',
      botToken: '123:test',
      demoMode: opts.demoMode ?? true,
      defaultMcpToken: '',
      seedOutputPath: '/nonexistent.json',
      simulateCooldownMs: 0,
    },
  };
  return { ctx, clock, sent };
}

export async function seeded(water = false) {
  const t = makeCtx();
  await seedDemo(t.ctx);
  if (water) await connectSecondShop(t.ctx);
  return t;
}

export const buyerId = (ctx: Ctx, name: string) => ctx.db.get<{ id: string }>('SELECT id FROM buyers WHERE name = ?', name)!.id;
export const mandateOf = (ctx: Ctx, name: string) => one<MandateRow>(ctx.db, 'SELECT * FROM mandates WHERE buyer_id = ? ORDER BY created_at DESC', buyerId(ctx, name))!;
export const ordersOf = (ctx: Ctx, name: string) => many<OrderRow>(ctx.db, 'SELECT * FROM orders WHERE buyer_id = ? ORDER BY created_at, rowid', buyerId(ctx, name));
export const lastOrder = (ctx: Ctx, name: string) => ordersOf(ctx, name).at(-1)!;
export const orderOf = (ctx: Ctx, id: string) => one<OrderRow>(ctx.db, 'SELECT * FROM orders WHERE id = ?', id)!;
