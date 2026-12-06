import { describe, expect, it } from 'vitest';
import { handleAction } from '../src/actions.ts';
import { buyerById, productsOf } from '../src/db/repo.ts';
import { pollPayment } from '../src/money.ts';
import { checkout } from '../src/orders.ts';
import { demoPastPurchase } from '../src/seed.ts';
import { dashboard, joinShop, setContact } from '../src/shops.ts';
import { stubPay } from '../src/stubs/yookassa.ts';
import { lastOrder, mandateOf, seeded } from './helpers.ts';

describe('DEMO_MODE jury path in the bot', () => {
  it('/start hvost → past purchase → one storefront purchase → offer → accept → reminder now → «Подтверждаю» → charged', async () => {
    const { ctx, sent, clock } = await seeded();
    const before = dashboard(ctx, ctx.db.get<{ id: string }>(`SELECT id FROM shops WHERE invite_code = 'hvost'`)!.id);
    expect(before.regularBuyers.filter((b) => b.mandateStatus === 'active')).toHaveLength(3); // Анна, Мария, Ирина

    const { buyer, shop } = joinShop(ctx, 'hvost', { telegramId: 777, name: 'Жюри' });
    expect(demoPastPurchase(ctx, buyer.id, shop.id)).toBe('Royal Canin Urinary S/O, 2 кг');
    expect(demoPastPurchase(ctx, buyer.id, shop.id)).toBeNull(); // once
    setContact(ctx, buyer.id, { email: 'jury@example.com' });

    const rc = productsOf(ctx.db, shop.id).find((p) => p.sku === 'RC-URI-2')!;
    const { orderId, paymentId } = await checkout(ctx, buyerById(ctx.db, buyer.id)!, { shopId: shop.id, items: [{ productId: rc.id, qty: 1 }] });
    stubPay(paymentId);
    await pollPayment(ctx, lastOrder(ctx, 'Жюри')); // the web's status check, no webhook needed
    expect(lastOrder(ctx, 'Жюри').id).toBe(orderId);
    const m = mandateOf(ctx, 'Жюри');
    expect(m).toMatchObject({ status: 'proposed', productKey: rc.normalizedKey });
    const offer = sent.filter((s) => s.to === 'Жюри');
    expect(offer).toHaveLength(1); // payment confirmation and the offer are one message
    expect(offer[0].text).toMatch(/^Оплата 2\s990\s₽ прошла.*\n.*\nПоручение — разрешение.*Шаг 2 из 3\.$/);
    expect(JSON.stringify(offer[0].buttons)).toBe(JSON.stringify([[{ text: 'Создать поручение', data: `m:${m.id}:accept` }]]));

    const at = clock.now().toISOString();
    await handleAction(ctx, `m:${m.id}:accept`, { buyerId: buyer.id });
    expect(sent.at(-1)!.text).toMatch(/Шаг 3 из 3/);
    expect(JSON.stringify(sent.at(-1)!.buttons)).toBe(JSON.stringify([[{ text: 'Показать напоминание', data: `m:${m.id}:remind_now` }]]));
    await handleAction(ctx, `m:${m.id}:remind_now`, { buyerId: buyer.id });
    expect(clock.now().toISOString() >= at).toBe(true);
    const o = lastOrder(ctx, 'Жюри');
    expect(o.status).toBe('reminded');
    expect(sent.at(-1)!.text).toMatch(/Как запасы\?/);

    await handleAction(ctx, `o:${o.id}:confirm`, { buyerId: buyer.id });
    expect(lastOrder(ctx, 'Жюри')).toMatchObject({ id: o.id, status: 'delivering', receiptStatus: 'pending' });
    expect(sent.filter((s) => s.to === 'Жюри').at(-1)!.text).toMatch(/^Готово: списано 2\s990\s₽ сохранённой картой, чек отправлен на jury@example\.com\.\nМагазин уже видит заказ в кабинете: https:\/\/regulyar\.test\/shop\/demo$/);
    const after = dashboard(ctx, shop.id);
    expect(after.regularBuyers.some((b) => b.name === 'Жюри' && b.mandateStatus === 'active')).toBe(true);
  });

  it('a shop connected live without a token: test shop, editable storefront, past purchase on its first packed product', async () => {
    const { ctx } = await seeded();
    const { createShop, editProduct, deleteProduct, joinShop: join } = await import('../src/shops.ts');
    const r = await createShop(ctx, { name: 'Кофейня', category: 'coffee', demoToken: true, rows: [{ Наименование: 'Фильтры, 100 шт', Цена: '290' }, { Наименование: 'Кофе в зёрнах, 1 кг', Цена: '1890' }] });
    expect(r.shop.isTest).toBe(true);
    const pets = await createShop(ctx, { name: 'Корм у дома', category: 'pets', demoToken: true, rows: [
      { Наименование: 'Влажный корм курица в соусе, 85 г', Цена: '62' },
      { Наименование: 'Наполнитель древесный, 8 кг', Цена: '450' },
      { Наименование: 'Сухой корм для кошек, индейка, 2 кг', Цена: '2490' },
    ] });
    const g = join(ctx, pets.shop.inviteCode, { telegramId: 779, name: 'Г2' });
    expect(demoPastPurchase(ctx, g.buyer.id, pets.shop.id)).toBe('Сухой корм для кошек, индейка, 2 кг');
    expect(JSON.stringify(r)).not.toMatch(/mcpToken|v1:/);
    const [filters, coffee] = ['Фильтры, 100 шт', 'Кофе в зёрнах, 1 кг'].map((t) => r.catalog!.products.find((p) => p.title === t)!);
    expect(editProduct(ctx, r.shop.id, coffee.id, { title: 'Кофе свежей обжарки, 1 кг', price: 199000, packSize: { value: 1, unit: 'kg' } })).toMatchObject({ price: 199000, normalizedKey: coffee.normalizedKey });
    expect(() => editProduct(ctx, r.shop.id, coffee.id, { price: 1.5 })).toThrow(/копеек/);
    expect(editProduct(ctx, r.shop.id, coffee.id, { imageUrl: 'https://img.example.com/coffee.jpg' }).imageUrl).toBe('https://img.example.com/coffee.jpg');
    expect(() => editProduct(ctx, r.shop.id, coffee.id, { imageUrl: 'javascript:alert(1)' })).toThrow(/http/);
    expect(editProduct(ctx, r.shop.id, coffee.id, { imageUrl: null }).imageUrl).toBeNull();
    const pics = await createShop(ctx, { name: 'Фото', category: 'other', demoToken: true, rows: [{ Наименование: 'Миска, 1 шт', Цена: '300', Фото: 'https://img.example.com/b.png' }, { Наименование: 'Мяч, 1 шт', Цена: '200', Фото: 'не ссылка' }] });
    expect(pics.catalog!.products.map((p) => [p.title.slice(0, 4), p.imageUrl])).toEqual([['Миск', 'https://img.example.com/b.png'], ['Мяч,', null]]);
    expect(deleteProduct(ctx, r.shop.id, filters.id)).toEqual({ ok: true, hidden: false });
    const { buyer } = join(ctx, r.shop.inviteCode, { telegramId: 778, name: 'Гость' });
    expect(demoPastPurchase(ctx, buyer.id, r.shop.id)).toBe('Кофе свежей обжарки, 1 кг');
    expect(deleteProduct(ctx, r.shop.id, coffee.id)).toEqual({ ok: true, hidden: true }); // has history → hidden
    expect(productsOf(ctx.db, r.shop.id)).toHaveLength(0);
  });

  it('AI offer text is cut to whole sentences and drops the question (the button asks it)', async () => {
    const { shortAiText } = await import('../src/orders.ts');
    const t = shortAiText('Корм у вас уходит примерно за месяц. Будем привозить заранее, пока ещё есть запас. Бюджет: до 3 000 ₽ за заказ и 6 000 ₽ в месяц. Создать поручение?');
    expect(t).toBe('Корм у вас уходит примерно за месяц. Будем привозить заранее, пока ещё есть запас. Бюджет: до 3 000 ₽ за заказ и 6 000 ₽ в месяц.');
    const cut = shortAiText('Первое предложение довольно длинное. ' + 'Второе. '.repeat(40), 60);
    expect(cut.length).toBeLessThanOrEqual(60);
    expect(cut).toMatch(/^Первое предложение довольно длинное\.( Второе\.)+$/);
  });

  it('web buyer without Telegram: the same guided steps arrive in the web inbox', async () => {
    const { ctx } = await seeded();
    const { buildApp } = await import('../src/app.ts');
    const app = buildApp(ctx);
    const join = (await app.inject({ method: 'POST', url: '/api/join/hvost', payload: { name: 'Веб', contact: { email: 'web@example.com' } } })).json();
    expect(join.demoNote).toMatch(/Royal Canin/);
    const auth = { authorization: `Bearer ${join.token}` };
    let inbox = (await app.inject({ method: 'GET', url: '/api/buyers/me/inbox', headers: auth })).json();
    expect(inbox[0].text).toMatch(/Шаг 1 из 3: купите «Royal Canin Urinary S\/O, 2 кг» ещё раз/);
    expect(inbox[0].buttons[0][0]).toMatchObject({ text: 'Открыть витрину', url: 'https://regulyar.test/s/hvost' });

    const rc = productsOf(ctx.db, join.shop.id).find((p) => p.sku === 'RC-URI-2')!;
    const order = (await app.inject({ method: 'POST', url: '/api/orders', headers: auth, payload: { shopId: join.shop.id, items: [{ productId: rc.id, qty: 1 }] } })).json();
    stubPay(order.paymentId);
    await app.inject({ method: 'GET', url: `/api/orders/${order.orderId}`, headers: auth });
    inbox = (await app.inject({ method: 'GET', url: '/api/buyers/me/inbox', headers: auth })).json();
    expect(inbox[0].text).toMatch(/Шаг 2 из 3/);
    const accept = inbox[0].buttons[0][0];
    expect(accept.text).toBe('Создать поручение');
    await app.inject({ method: 'POST', url: '/api/actions', headers: auth, payload: { data: accept.data } });
    inbox = (await app.inject({ method: 'GET', url: '/api/buyers/me/inbox', headers: auth })).json();
    expect(inbox[0].buttons[0][0].text).toBe('Показать напоминание');
  });

  it('guided tour: /api/demo/tour/pay pays a web buyer\'s order (offline → simulated), then the normal flow runs', async () => {
    const { ctx } = await seeded();
    const { buildApp } = await import('../src/app.ts');
    const { createShop } = await import('../src/shops.ts');
    const app = buildApp(ctx);
    const shop = await createShop(ctx, { name: 'Тур', category: 'coffee', demoToken: true, rows: [{ Наименование: 'Кофе в зёрнах, 1 кг', Цена: '1890' }] });
    const join = (await app.inject({ method: 'POST', url: `/api/join/${shop.shop.inviteCode}`, payload: { name: 'Гость', contact: { email: 'g@example.com' } } })).json();
    const auth = { authorization: `Bearer ${join.token}` };
    const coffee = shop.catalog!.products[0];
    const order = (await app.inject({ method: 'POST', url: '/api/orders', headers: auth, payload: { shopId: shop.shop.id, items: [{ productId: coffee.id, qty: 1 }] } })).json();
    const paid = (await app.inject({ method: 'POST', url: '/api/demo/tour/pay', headers: auth, payload: { orderId: order.orderId } })).json();
    expect(paid).toMatchObject({ mode: 'stub', status: 'succeeded', order: { status: 'delivering' } });
    expect((await app.inject({ method: 'POST', url: '/api/demo/tour/pay', headers: auth, payload: { orderId: order.orderId } })).statusCode).toBe(409);
    // the web tour's shape: checkout + pay in one call
    const second = (await app.inject({ method: 'POST', url: '/api/demo/tour-pay', headers: auth, payload: { shopId: shop.shop.id, items: [{ productId: coffee.id, qty: 1 }] } })).json();
    expect(second).toMatchObject({ mode: 'stub', status: 'succeeded', order: { status: 'delivering' } });
    expect(second.orderId).not.toBe(order.orderId);

    const inbox = (await app.inject({ method: 'GET', url: '/api/buyers/me/inbox', headers: auth })).json();
    const offer = inbox.find((m: any) => m.buttons?.[0]?.[0]?.text === 'Создать поручение');
    await app.inject({ method: 'POST', url: '/api/actions', headers: auth, payload: { data: offer.buttons[0][0].data } });
    const m = (await app.inject({ method: 'GET', url: '/api/buyers/me/mandates', headers: auth })).json()[0];
    await app.inject({ method: 'POST', url: '/api/actions', headers: auth, payload: { data: `m:${m.id}:remind_now` } });
    const m2 = (await app.inject({ method: 'GET', url: '/api/buyers/me/mandates', headers: auth })).json()[0];
    const done = (await app.inject({ method: 'POST', url: `/api/orders/${m2.nextOrder.id}/action`, headers: auth, payload: { action: 'confirm' } })).json();
    expect(done.order.status).toBe('delivering');
    expect(done.message).toMatch(/^Готово: списано/);
    // «сверх бюджета»: invoice link for the mandate at budget + 500 ₽, then its status
    const inv = (await app.inject({ method: 'POST', url: '/api/demo/tour/invoice', headers: auth, payload: {} })).json();
    expect(inv).toMatchObject({ status: 'pending', amount: m2.budgetPerOrder + 50000 });
    expect(inv.url).toMatch(/stub-pay\/sim-inv-/);

    const dash = (await app.inject({ method: 'GET', url: `/api/shops/${shop.shop.id}/dashboard`, headers: { authorization: `Bearer ${shop.adminToken}` } })).json();
    expect(dash.mcpCalls.map((c: any) => c.tool)).toEqual(expect.arrayContaining(['create_invoice', 'get_invoice', 'create_payment']));
    expect(dash.mcpCalls.find((c: any) => c.tool === 'create_payment')).toMatchObject({ status: 'succeeded', amount: 189000 });
    // right after «Подтверждаю» the next delivery is ~a month out: the cabinet still shows the money
    expect(dash.nextMandateOrders).toHaveLength(1);
    expect(dash.nextMandateOrders[0]).toMatchObject({ total: 189000, buyerName: 'Гость' });
    expect(dash.forecastRevenue).toBeGreaterThanOrEqual(189000);
    expect(dash.forecastOrders).toBeGreaterThanOrEqual(1);
    expect((await app.inject({ method: 'GET', url: `/api/shops/${shop.shop.id}/mcp`, headers: { authorization: `Bearer ${shop.adminToken}` } })).json().calls.length).toBeGreaterThan(0);
  });

  it('AI cache: a fast failure is retried once, an LLM answer is cached by content', async () => {
    const { ctx } = await seeded();
    const { aiCached } = await import('../src/aicache.ts');
    let calls = 0;
    const flaky = async () => (++calls === 1 ? { result: 'x', source: 'fallback' as const } : { result: 'ИИ-текст', source: 'llm' as const });
    expect(await aiCached(ctx, 'k', { a: 1 }, flaky, 5000)).toMatchObject({ result: 'ИИ-текст', source: 'llm' });
    expect(calls).toBe(2);
    expect(await aiCached(ctx, 'k', { a: 1 }, flaky, 5000)).toMatchObject({ result: 'ИИ-текст', source: 'llm' });
    expect(calls).toBe(2); // from the cache
    const slow = () => new Promise<{ result: string; source: 'llm' }>((r) => setTimeout(() => r({ result: 'поздно', source: 'llm' }), 2600));
    expect(await aiCached(ctx, 'k', { a: 2 }, slow, 2500)).toBeNull(); // timed out
    await new Promise((r) => setTimeout(r, 300));
    expect(await aiCached(ctx, 'k', { a: 2 }, slow, 2500)).toMatchObject({ result: 'поздно' }); // the late answer was cached
  });
});
