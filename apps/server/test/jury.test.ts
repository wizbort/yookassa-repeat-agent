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
    expect(demoPastPurchase(ctx, buyer.id, shop.id)).toBe(true);
    expect(demoPastPurchase(ctx, buyer.id, shop.id)).toBe(false); // once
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
});
