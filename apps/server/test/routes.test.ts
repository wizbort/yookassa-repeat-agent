import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { buyerToken, rateLimit, verifyBuyerToken, verifyInitData } from '../src/auth.ts';
import { seedDemo } from '../src/seed.ts';
import { decrypt, encrypt, parseCsv } from '../src/util.ts';
import { DAY, makeCtx } from './helpers.ts';

const PRICE = [
  { Наименование: 'Кофе в зёрнах, свежая обжарка, 1 кг', Цена: '1 890,00', Категория: 'Кофе', Артикул: 'C-1' },
  { Наименование: 'Фильтры бумажные, 100 шт', Цена: 290, Категория: 'Аксессуары', Артикул: 'F-1' },
];

async function setup(demoMode = true) {
  const t = makeCtx({ demoMode });
  const app = buildApp(t.ctx);
  const call = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, token?: string) => {
    const r = await app.inject({ method, url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
    return { status: r.statusCode, body: r.headers['content-type']?.includes('json') ? r.json() : r.body, headers: r.headers };
  };
  return { ...t, app, call };
}

describe('API', () => {
  it('auth edge cases: non-ASCII signature is rejected (not a 500), rate limit answers 429', () => {
    const t = buyerToken('b1', 'secret');
    const [id, exp, sig] = t.split('.');
    expect(verifyBuyerToken(t, 'secret')).toBe('b1');
    expect(verifyBuyerToken(`${id}.${exp}.${'я'.repeat(sig.length)}`, 'secret')).toBeNull();
    for (let i = 0; i < 3; i++) rateLimit('test:rl', 3);
    expect(() => rateLimit('test:rl', 3)).toThrow(expect.objectContaining({ status: 429 }));
  });

  it('shop connects with a price list → products, invite link, admin key; token stored encrypted; cabinet needs the key', async () => {
    const { ctx, call } = await setup();
    const r = await call('POST', '/api/shops', { name: 'Кофейня', category: 'coffee', token: '', priceList: PRICE });
    expect(r.status).toBe(200);
    expect(r.body.inviteUrl).toBe(`https://t.me/regulyar_bot?start=${r.body.shop.inviteCode}`);
    expect(r.body.catalog.products.find((p: any) => p.sku === 'C-1')).toMatchObject({ price: 189000, packSize: { value: 1, unit: 'kg' } });
    expect(r.body.shop.mcpToken).toBeUndefined();
    const id = r.body.shop.id;
    expect((await call('GET', `/api/shops/${id}/dashboard`)).status).toBe(401);
    expect((await call('GET', `/api/shops/${id}/dashboard`, undefined, 'wrong')).status).toBe(401);
    const dash = await call('GET', `/api/shops/${id}/dashboard`, undefined, r.body.adminToken);
    expect(dash.status).toBe(200);
    expect(dash.body.forecast).toHaveLength(30);
    expect(ctx.db.get<{ admin_token_hash: string }>('SELECT admin_token_hash FROM shops')!.admin_token_hash).not.toBe(r.body.adminToken);

    expect((await call('GET', `/api/shops/${id}/qr`)).headers['content-type']).toBe('image/png');
    expect((await call('POST', '/api/shops', { name: '', category: 'coffee' })).status).toBe(400);
  });

  it('buyer joins, buys twice → agent offers a mandate in the inbox → accept with the same button data as Telegram', async () => {
    const { call, clock } = await setup();
    const shop = (await call('POST', '/api/shops', { name: 'Кофейня', category: 'coffee', priceList: PRICE })).body;
    expect((await call('GET', `/api/join/${shop.shop.inviteCode}`)).body.name).toBe('Кофейня');
    const joined = await call('POST', `/api/join/${shop.shop.inviteCode}`, { name: 'Пётр', contact: { email: 'petr@example.com' } });
    const t = joined.body.token;
    expect((await call('GET', '/api/buyers/me/shops', undefined, t)).body).toHaveLength(1);
    expect((await call('GET', '/api/buyers/me/shops', undefined, t)).body[0].inviteCode).toBe(shop.shop.inviteCode);
    const noContact = (await call('POST', `/api/join/${shop.shop.inviteCode}`, { name: 'Без контакта' })).body.token;
    expect((await call('GET', '/api/buyers/me/shops', undefined, noContact)).body).toEqual([]);
    expect((await call('GET', '/api/buyers/me/shops')).status).toBe(401);

    const coffee = shop.catalog.products.find((p: any) => p.sku === 'C-1');
    for (let i = 0; i < 2; i++) {
      const order = await call('POST', '/api/orders', { shopId: shop.shop.id, items: [{ productId: coffee.id, qty: 1 }], returnUrl: 'https://regulyar.test/s/x' }, t);
      expect(order.status).toBe(200);
      expect(order.body.confirmationUrl).toMatch(/stub-pay\/sim-/);
      const paid = await call('GET', `/api/demo/stub-pay/${order.body.paymentId}`);
      expect(paid.headers.location).toBe(`https://regulyar.test/s/x?paid=${order.body.orderId}`);
      expect((await call('GET', `/api/orders/${order.body.orderId}`, undefined, t)).body.status).toBe('delivering');
      clock.advance(14 * DAY);
    }
    const inbox = (await call('GET', '/api/buyers/me/inbox', undefined, t)).body;
    const offer = inbox.find((m: any) => /Создать поручение/.test(JSON.stringify(m.buttons)));
    expect(offer.text).toMatch(/Поручение — разрешение.*Шаг 2 из 3/); // DEMO_MODE guided text, any shop
    const accept = offer.buttons.flat().find((b: any) => b.text === 'Создать поручение');
    const acted = await call('POST', '/api/actions', { data: accept.data }, t);
    expect(acted.body.message).toMatch(/Поручение создано/);
    const [m] = (await call('GET', '/api/buyers/me/mandates', undefined, t)).body;
    expect(m).toMatchObject({ status: 'active', paymentMethodId: 'saved', shop: { name: 'Кофейня' }, items: [{ title: 'Кофе в зёрнах, свежая обжарка, 1 кг', price: 189000 }] });
    // DEMO_MODE adds a purchase of this coffee 28 days back on join: three restocks
    expect(m.estimate).toMatchObject({ intervalDays: 28, basedOn: 3 });

    // another buyer cannot touch it
    const other = (await call('POST', `/api/join/${shop.shop.inviteCode}`, { name: 'Чужой', contact: { phone: '+7 999 000-00-00' } })).body.token;
    expect((await call('POST', `/api/mandates/${m.id}/pause`, {}, other)).status).toBe(404);
    expect((await call('POST', '/api/actions', { data: accept.data }, other)).status).toBe(404);
    const paused = await call('POST', `/api/mandates/${m.id}/pause`, {}, t);
    expect(paused.body.status).toBe('paused');
    expect((await call('POST', `/api/mandates/${m.id}/pause`, {}, t)).body.status).toBe('active'); // toggles
  });

  it('order action returns {order, mandate, message}; link tokens survive the demo fast-forward', async () => {
    const { ctx, call } = await setup();
    await seedDemo(ctx);
    const mariaId = () => ctx.db.get<{ id: string }>(`SELECT id FROM buyers WHERE name = 'Мария'`)!.id;
    const old = buyerToken(mariaId(), 'test-secret');
    await call('POST', '/api/demo/simulate', { action: 'advance', days: 40 });
    expect((await call('GET', '/api/buyers/me', undefined, old)).status).toBe(200); // expiry is wall-clock time
    await call('POST', '/api/demo/simulate', { action: 'reset' });
    expect((await call('GET', '/api/buyers/me', undefined, old)).status).toBe(401); // reset removed that buyer

    const t = buyerToken(mariaId(), 'test-secret');
    await call('POST', '/api/demo/simulate', { action: 'advance', days: 1.5 });
    const [m] = (await call('GET', '/api/buyers/me/mandates', undefined, t)).body;
    expect(m.nextOrder.status).toBe('reminded');
    const r = await call('POST', `/api/orders/${m.nextOrder.id}/action`, { action: 'postpone', days: 5 }, t);
    expect(r.status).toBe(200);
    expect(r.body.order.status).toBe('scheduled');
    expect(r.body.message).toMatch(/Перенесли/);
    expect(r.body.mandate.intervalDays).toBeGreaterThan(20);
  });

  it('checkout validation: membership, contact for the receipt, quantities', async () => {
    const { call } = await setup();
    const shop = (await call('POST', '/api/shops', { name: 'Кофейня', category: 'coffee', priceList: PRICE })).body;
    const t = (await call('POST', `/api/join/${shop.shop.inviteCode}`, { name: 'Без почты' })).body.token;
    const item = [{ productId: shop.catalog.products[0].id, qty: 1 }];
    expect((await call('POST', '/api/orders', { shopId: shop.shop.id, items: item }, t)).body.error).toMatch(/чек/);
    expect((await call('POST', '/api/buyers/me/contact', { contact: { phone: '8 (999) 123-45-67' } }, t)).body.contact).toEqual({ phone: '79991234567' });
    expect((await call('POST', '/api/orders', { shopId: 'nope', items: item }, t)).status).toBe(403);
    expect((await call('POST', '/api/orders', { shopId: shop.shop.id, items: [{ ...item[0], qty: 0 }] }, t)).status).toBe(400);
    expect((await call('POST', '/api/buyers/me/contact', { email: 'bad' }, t)).status).toBe(400);
  });

  it('demo: timeline with steps and real/simulated flags, masked data, second shop, rate limit and DEMO_MODE', async () => {
    const { ctx, call } = await setup();
    await seedDemo(ctx);
    const tl = (await call('POST', '/api/demo/simulate', { action: 'advance', days: 3 })).body;
    expect(tl.events.some((e: any) => e.step === 3 && /Напоминание/.test(e.title))).toBe(true);
    expect(JSON.stringify(tl)).not.toMatch(/@example\.com|pm_demo|pm_fail/);
    expect((await call('GET', '/api/demo/dashboard')).body.shop.name).toBe('Хвост и Миска');
    const second = (await call('POST', '/api/demo/simulate', { action: 'connect_second_shop' })).body;
    expect(second.events.some((e: any) => e.step === 6)).toBe(true);
    const m = (await call('GET', '/api/demo/metrics')).body;
    expect(m).toMatchObject({ before: { steps: 5, fields: 11 }, after: { taps: 1 }, shops: 2 });
    const buyers = (await call('GET', '/api/demo/buyers')).body;
    expect(buyers.find((b: any) => b.name === 'Ольга')).toMatchObject({ contact: 'o*****@example.com' });
    expect(buyers[0].link).toMatch(/\/s\/hvost\?t=/);

    ctx.config.simulateCooldownMs = 60_000; // the previous call was just now
    const limited = await call('POST', '/api/demo/simulate', { action: 'advance', days: 1 });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);

    const prod = await setup(false);
    expect((await prod.call('POST', '/api/demo/simulate', { action: 'advance', days: 1 })).status).toBe(403);
    expect((await prod.call('GET', '/api/demo/metrics')).status).toBe(200);
  });

  it('unknown ids → 404 with a Russian message', async () => {
    const { call } = await setup();
    expect((await call('GET', '/api/shops/nope')).body).toEqual({ error: 'Магазин не найден' });
    expect((await call('POST', '/api/join/nope', { name: 'x' })).status).toBe(404);
  });
});

describe('auth and utils', () => {
  it('buyer link token: valid, tampered, expired', () => {
    const now = new Date('2026-12-06T00:00:00Z');
    const t = buyerToken('b1', 's', now, 1);
    expect(verifyBuyerToken(t, 's', now)).toBe('b1');
    expect(verifyBuyerToken(t.replace('b1', 'b2'), 's', now)).toBeNull();
    expect(verifyBuyerToken(t, 's', new Date(now.getTime() + 2 * DAY))).toBeNull();
  });
  it('Telegram initData HMAC', () => {
    const bot = '123:ABC';
    const now = new Date('2026-12-06T00:00:00Z');
    const fields = { auth_date: String(now.getTime() / 1000), user: JSON.stringify({ id: 42, first_name: 'Аня' }) };
    const check = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
    const hash = createHmac('sha256', createHmac('sha256', 'WebAppData').update(bot).digest()).update(check).digest('hex');
    const data = new URLSearchParams({ ...fields, hash }).toString();
    expect(verifyInitData(data, bot, now)?.id).toBe(42);
    expect(verifyInitData(data, 'other', now)).toBeNull();
    expect(verifyInitData(data, bot, new Date(now.getTime() + 2 * DAY))).toBeNull();
  });
  it('AES-GCM token encryption rejects a wrong key', () => {
    const enc = encrypt('tok', 'a');
    expect(decrypt(enc, 'a')).toBe('tok');
    expect(() => decrypt(enc, 'b')).toThrow();
  });
  it('CSV with quotes and semicolons', () => {
    expect(parseCsv('a;b\n"x;""y""";2')).toEqual([{ a: 'x;"y"', b: '2' }]);
  });
});
