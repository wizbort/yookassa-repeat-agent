import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.ts';
import { startBuyerBot } from './bot.ts';
import { startShopBot } from './shopbot.ts';
import type { Ctx, Notifier } from './ctx.ts';
import { openDb } from './db/index.ts';
import { createPorts } from './ports.ts';
import { startScheduler } from './scheduler.ts';
import { readSeedOutput, seedDemo } from './seed.ts';
import { stubConfig } from './stubs/yookassa.ts';
import { demoClock } from './util.ts';

const root = resolve(fileURLToPath(import.meta.url), '../../../..');
const env = process.env;
const port = Number(env.PORT) || 3000;

if (!env.APP_SECRET) console.warn('APP_SECRET is not set: tokens are signed/encrypted with a dev key — set it in production');

const config: Ctx['config'] = {
  appSecret: env.APP_SECRET || 'dev-only-secret',
  publicUrl: (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, ''),
  botUsername: env.TELEGRAM_BOT_USERNAME || '',
  shopBotUsername: env.TELEGRAM_SHOP_BOT_USERNAME || '',
  botToken: env.TELEGRAM_BOT_TOKEN || '',
  demoMode: env.DEMO_MODE === '1',
  defaultMcpToken: env.YOOKASSA_MCP_TOKEN || '',
  seedOutputPath: env.SEED_OUTPUT || resolve(root, 'scripts/seed-output.json'),
  simulateCooldownMs: Number(env.SIMULATE_COOLDOWN_SEC ?? 60) * 1000,
};
// links on the stub's hosted page point to this API (may differ from the web app's PUBLIC_URL)
stubConfig.apiUrl = (env.API_PUBLIC_URL || config.publicUrl).replace(/\/$/, '');

const db = openDb(env.DB_PATH || resolve(root, 'data/regulyar.db'));
const silent: Notifier = { buyer: async () => {}, shop: async () => {} };
const ctx: Ctx = { db, clock: demoClock(), ports: createPorts(env), notifier: silent, config };

const seeded = env.SEED !== '0' && (await seedDemo(ctx, readSeedOutput(config.seedOutputPath), { water: env.SEED_WATER === '1' }));
if (seeded) console.log(`demo data seeded; cabinet of «${seeded.shop.name}»: ${config.publicUrl}/shop/${seeded.shop.id} key ${seeded.adminToken}`);

// two bots in one process: buyers (TELEGRAM_BOT_TOKEN) and shop owners (TELEGRAM_SHOP_BOT_TOKEN)
const shopBot = env.TELEGRAM_SHOP_BOT_TOKEN ? await startShopBot(ctx, env.TELEGRAM_SHOP_BOT_TOKEN) : null;
const bot = config.botToken ? await startBuyerBot(ctx, config.botToken) : null;
if (!bot) console.log('buyer bot is off (no TELEGRAM_BOT_TOKEN or Telegram unreachable); the web inbox still works');
if (!shopBot) console.log('shop bot is off (no TELEGRAM_SHOP_BOT_TOKEN); shops use the web cabinet');

const app = buildApp(ctx);
await app.listen({ port, host: env.HOST || '0.0.0.0' });
const stop = startScheduler(ctx, Number(env.TICK_MS) || 30_000);
console.log(`Регуляр API on :${port} · YooKassa ${config.defaultMcpToken ? 'live (demo shops use YOOKASSA_MCP_TOKEN)' : 'offline stub'} · LLM ${ctx.ports.ai.enabled ? 'on' : 'fallback'} · demo ${config.demoMode ? 'on' : 'off'}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.once(sig, async () => {
    stop();
    await bot?.stop();
    await shopBot?.stop();
    await app.close();
    process.exit(0);
  });
