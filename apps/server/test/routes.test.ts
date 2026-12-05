import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { seedDemo } from '../src/seed.ts';
import { decrypt, encrypt, parseCsv } from '../src/util.ts';
import { DAY, makeCtx } from './helpers.ts';

const CSV = 'Наименование;Цена;Категория;Артикул\nКофе в зёрнах, 1 кг;1 890,00;Кофе;C-1\n"Фильтры ""V60"", 100 шт";290;Аксессуары;F-1';

async function setup(demoMode = true) {
  const t = makeCtx({ demoMode });
  const app = buildApp(t.ctx);
  const call = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => {
    const r = await app.inject({ method, url, payload });
    return { status: r.statusCode, body: r.headers['content-type']?.includes('json') ? r.json() : r.body, headers: r.headers };
  };
  return { ...t, app, call };
}

describe('API', () => {
  it('shop connects with a CSV price list → products, invite links, QR; token stored encrypted', async () => {
    const { ctx, call } = await setup();
    const r = await call('POST', '/api/shops', { name: 'Кофейня', category: 'coffee', token: 'secret-mcp-token', csv: CSV });
    expect(r.status).toBe(200);
    expect(r.body.products).toHaveLength(2);
    expect(r.body.products.find((p: any) => p.sku === 'C-1')).toMatchObject({ price: 189000, packSize: { value: 1, unit: 'kg' } });
    expect(r.body.links.telegram).toBe(`https://t.me/regulyar_bot?start=${r.body.shop.inviteCode}`);
    expect(r.body.shop.mcpToken).toBeUndefined();
    const stored = ctx.db.get<{ mcp_token: string }>('SELECT mcp_token FROM shops')!.mcp_token;
    expect(stored).not.toContain('secret-mcp-token');
    expect(decrypt(stored, 'test-secret')).toBe('secret-mcp-token');

    const qr = await call('GET', `/api/shops/${r.body.shop.id}/qr`);
    expect(qr.headers['content-type']).toBe('image/png');
    expect((await call('POST', '/api/shops', { name: '', category: 'coffee' })).status).toBe(400);
  });

  it('buyer joins, buys twice on the storefront → agent offers a mandate in the inbox → accept via the same callback data as Telegram', async () => {
    const { call, clock } = await setup();
    const shop = (await call('POST', '/api/shops', { name: 'Кофейня', category: 'coffee', csv: CSV })).body;
    const joined = await call('POST', `/api/join/${shop.shop.inviteCode}`, { name: 'Пётр', email: 'petr@example.com' });
    expect(joined.status).toBe(200);
    const buyerId = joined.body.buyer.id;
    expect((await call('GET', `/api/buyers/${buyerId}/shops`)).body.shops).toHaveLength(1);

    const coffee = shop.products.find((p: any) => p.sku === 'C-1');
    for (let i = 0; i < 2; i++) {
      const order = await call('POST', '/api/orders', { buyerId, shopId: shop.shop.id, items: [{ productId: coffee.id, qty: 1 }] });
      expect(order.status).toBe(200);
      expect(order.body.confirmationUrl).toMatch(/stub-pay/);
      const paid = await call('GET', `/api/demo/stub-pay/${order.body.order.paymentId}`);
      expect(paid.status).toBe(302);
      expect((await call('GET', `/api/orders/${order.body.order.id}`)).body.status).toBe('delivering');
      clock.advance(14 * DAY);
    }
    const inbox = (await call('GET', `/api/buyers/${buyerId}/inbox`)).body.messages;
    const offer = inbox.find((m: any) => /Создать поручение/.test(JSON.stringify(m.buttons)));
    expect(offer.text).toMatch(/14 дн/);
    const accept = offer.buttons.flat().find((b: any) => b.text === 'Создать поручение');
    expect((await call('POST', '/api/actions', { data: accept.data, buyerId })).status).toBe(200);
    const mandates = (await call('GET', `/api/buyers/${buyerId}/mandates`)).body.mandates;
    expect(mandates[0]).toMatchObject({ status: 'active', items: [{ title: 'Кофе в зёрнах, 1 кг' }] });
    expect(mandates[0].paymentMethodId).toBeTruthy();

    // somebody else's buyer id cannot press this buyer's buttons
    expect((await call('POST', '/api/actions', { data: accept.data, buyerId: 'b-other' })).status).toBe(404);
  });

  it('checkout validation: membership, contact for the receipt, stock', async () => {
    const { call } = await setup();
    const shop = (await call('POST', '/api/shops', { name: 'Кофейня', category: 'coffee', csv: CSV })).body;
    const noContact = (await call('POST', `/api/join/${shop.shop.inviteCode}`, { name: 'Без почты' })).body.buyer.id;
    const item = [{ productId: shop.products[0].id, qty: 1 }];
    expect((await call('POST', '/api/orders', { buyerId: noContact, shopId: shop.shop.id, items: item })).body.error).toMatch(/чека/);
    expect((await call('PUT', `/api/buyers/${noContact}/contact`, { phone: '8 (999) 123-45-67' })).body.contact).toEqual({ phone: '+79991234567' });
    expect((await call('POST', '/api/orders', { buyerId: noContact, shopId: 'nope', items: item })).status).toBe(403);
    expect((await call('POST', '/api/orders', { buyerId: noContact, shopId: shop.shop.id, items: [{ ...item[0], qty: 0 }] })).status).toBe(400);
    expect((await call('PUT', `/api/buyers/${noContact}/contact`, { email: 'bad' })).status).toBe(400);
  });

  it('demo endpoints: timeline, dashboards, metrics; simulate only in DEMO_MODE', async () => {
    const { ctx, call } = await setup();
    await seedDemo(ctx);
    const shops = (await call('GET', '/api/demo/shops')).body.shops;
    expect(shops.map((s: any) => s.shop.name)).toEqual(['Хвост и Миска', 'Родник 19']);
    expect(shops[0].totals.forecastRevenue30d).toBeGreaterThan(0);

    const sim = await call('POST', '/api/demo/simulate', { days: 3 });
    expect(sim.status).toBe(200);
    expect(sim.body.metrics.reminders).toBeGreaterThanOrEqual(3);
    const m = (await call('GET', '/api/demo/metrics')).body;
    expect(m.before).toMatchObject({ steps: 5, fields: 11 });
    expect(m.after).toMatchObject({ steps: 1, taps: 1 });
    const tl = (await call('GET', '/api/demo/timeline?limit=5&types=mandate.offered')).body.events;
    expect(tl[0]).toMatchObject({ type: 'mandate.offered', buyerName: 'Анна', shopName: 'Хвост и Миска' });

    const prod = await setup(false);
    expect((await prod.call('POST', '/api/demo/simulate', { days: 1 })).status).toBe(403);
    expect((await prod.call('GET', '/api/demo/metrics')).status).toBe(200);
  });

  it('unknown ids → 404 with a message', async () => {
    const { call } = await setup();
    expect((await call('GET', '/api/shops/nope/dashboard')).body).toEqual({ error: 'Магазин не найден' });
    expect((await call('POST', '/api/mandates/nope/accept')).status).toBe(404);
    expect((await call('POST', '/api/join/nope', { name: 'x' })).status).toBe(404);
  });
});

describe('util', () => {
  it('AES-GCM rejects a wrong key', () => {
    const enc = encrypt('tok', 'a');
    expect(decrypt(enc, 'a')).toBe('tok');
    expect(() => decrypt(enc, 'b')).toThrow();
  });
  it('CSV with quotes and semicolons', () => {
    expect(parseCsv('a;b\n"x;""y""";2')).toEqual([{ a: 'x;"y"', b: '2' }]);
  });
});
