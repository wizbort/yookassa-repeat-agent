import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.ts';
import { startBot } from './bot.ts';
import type { Ctx, Notifier } from './ctx.ts';
import { openDb } from './db/index.ts';
import { loadPorts } from './ports.ts';
import { startScheduler, tick } from './scheduler.ts';
import { readSeedOutput, seedDemo } from './seed.ts';
import { stubConfig } from './stubs/yookassa.ts';
import { demoClock } from './util.ts';

const root = resolve(fileURLToPath(import.meta.url), '../../../..');
const env = process.env;
const port = Number(env.PORT) || 3000;

const appSecret = env.APP_SECRET || 'dev-only-secret';
if (!env.APP_SECRET) console.warn('APP_SECRET is not set: shop tokens are encrypted with a dev key');

const config: Ctx['config'] = {
  appSecret,
  publicUrl: (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, ''),
  botUsername: env.TELEGRAM_BOT_USERNAME || '',
  demoMode: env.DEMO_MODE === '1',
  defaultMcpToken: env.YOOKASSA_MCP_TOKEN || '',
  seedOutputPath: env.SEED_OUTPUT || resolve(root, 'scripts/seed-output.json'),
};
stubConfig.publicUrl = env.API_PUBLIC_URL || `http://localhost:${port}`;

const db = openDb(env.DB_PATH || resolve(root, 'data/regulyar.db'));
const ports = await loadPorts(env);
const silent: Notifier = { buyer: async () => {}, shop: async () => {} };
const ctx: Ctx = { db, clock: demoClock(), ports, notifier: silent, config };

if (env.SEED !== '0' && (await seedDemo(ctx, readSeedOutput(config.seedOutputPath)))) console.log('demo data seeded');
await tick(ctx);

const bot = env.TELEGRAM_BOT_TOKEN ? await startBot(ctx, env.TELEGRAM_BOT_TOKEN) : null;
if (!bot) console.log('TELEGRAM_BOT_TOKEN not set: bot disabled, web inbox still works');

const app = buildApp(ctx);
await app.listen({ port, host: env.HOST || '0.0.0.0' });
const stop = startScheduler(ctx, Number(env.TICK_MS) || 30_000);
console.log(`Регуляр API on :${port} · ports ${JSON.stringify(ports.sources)} · demo ${config.demoMode ? 'on' : 'off'}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.once(sig, async () => {
    stop();
    await bot?.stop();
    await app.close();
    process.exit(0);
  });
