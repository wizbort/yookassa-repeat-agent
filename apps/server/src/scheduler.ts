import { logEvent, type Ctx } from './ctx.ts';
import { many, type OrderRow } from './db/repo.ts';
import { handleSilence, markDelivered, planOrders, pollPayments, pollReceipts, processOrder, sendReminders } from './flow.ts';

/** One pass over everything time-driven. Order matters: plan → remind → silence → stock/charge → polls. */
export async function tick(ctx: Ctx) {
  const steps: [string, () => unknown][] = [
    ['plan', () => planOrders(ctx)],
    ['remind', () => sendReminders(ctx)],
    ['silence', () => handleSilence(ctx)],
    [
      'process',
      async () => {
        for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE status IN ('confirmed','stock_confirmed')`)) await processOrder(ctx, o);
      },
    ],
    ['payments', () => pollPayments(ctx)],
    ['receipts', () => pollReceipts(ctx)],
    ['delivery', () => markDelivered(ctx)],
  ];
  for (const [name, fn] of steps) {
    try {
      await fn();
    } catch (e) {
      // one broken step must not stop reminders or charges for everyone else
      logEvent(ctx, 'system', 'scheduler.error', { step: name, error: String(e) });
    }
  }
}

export function startScheduler(ctx: Ctx, everyMs = 30_000) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await tick(ctx);
    } finally {
      running = false;
    }
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
