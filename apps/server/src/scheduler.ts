import { logEvent, type Ctx } from './ctx.ts';
import { many, type OrderRow } from './db/repo.ts';
import { handleSilence, markDelivered, planOrders, processOrder, sendReminders } from './flow.ts';
import { pollPayments, pollReceipts, reconcileCharging } from './money.ts';

/** One pass over everything time-driven. Order: reconcile in-flight charges → plan → remind → silence → stock/charge → polls. */
export async function tick(ctx: Ctx) {
  const steps: [string, () => unknown][] = [
    ['reconcile', () => reconcileCharging(ctx)],
    ['plan', () => planOrders(ctx)],
    ['remind', () => sendReminders(ctx)],
    ['silence', () => handleSilence(ctx)],
    [
      'process',
      async () => {
        for (const o of many<OrderRow>(ctx.db, `SELECT * FROM orders WHERE status IN ('confirmed','stock_confirmed') OR (status = 'failed' AND next_attempt_at IS NOT NULL)`))
          await processOrder(ctx, o);
      },
    ],
    ['payments', () => pollPayments(ctx)],
    ['receipts', () => pollReceipts(ctx)],
    ['delivery', () => markDelivered(ctx)],
  ];
  for (const [step, fn] of steps) {
    try {
      await fn();
    } catch (e) {
      // one broken step must not stop reminders or charges for everyone else
      logEvent(ctx, 'system', 'scheduler.error', '', { step, error: String(e).slice(0, 300) });
    }
  }
}

/** setInterval tick; the first run at start-up catches up on anything missed while the server was down. */
export function startScheduler(ctx: Ctx, everyMs = 30_000) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await tick(ctx);
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
