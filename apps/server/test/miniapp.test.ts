import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { joinShop, setContact } from '../src/shops.ts';
import { seeded } from './helpers.ts';

/** Telegram Mini App initData for user 555, signed with the test bot token from helpers. */
function initData(userId: number) {
  const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: userId, first_name: 'Тест' }) };
  const check = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const hash = createHmac('sha256', createHmac('sha256', 'WebAppData').update('123:test').digest()).update(check).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

describe('Mini App after the bot onboarded the buyer', () => {
  it('GET /api/buyers/me has the contact; POST /api/join with {} reuses the buyer, no form', async () => {
    const { ctx } = await seeded();
    const { buyer } = joinShop(ctx, 'hvost', { telegramId: 555, name: 'Тест' }); // bot /start hvost
    setContact(ctx, buyer.id, { email: 'tg@example.com' }); // bot asked for the contact
    const app = buildApp(ctx);
    const headers = { 'x-telegram-init-data': initData(555) };
    const me = (await app.inject({ method: 'GET', url: '/api/buyers/me', headers })).json();
    expect(me).toMatchObject({ id: buyer.id, contact: { email: 'tg@example.com' } });
    const join = await app.inject({ method: 'POST', url: '/api/join/hvost', headers, payload: {} });
    expect(join.statusCode).toBe(200);
    expect(join.json().buyer.id).toBe(buyer.id);
    expect((await app.inject({ method: 'GET', url: '/api/buyers/me', headers: { 'x-telegram-init-data': initData(556) } })).statusCode).toBe(401); // unknown → form
  });
});

describe('buyer bot: pasted invite link or code', () => {
  it('reads t.me ?start=, web /s/ links and bare codes of existing shops only', async () => {
    const { inviteCodeFrom } = await import('../src/bot.ts');
    const exists = (c: string) => c === 'hvost';
    expect(inviteCodeFrom('https://t.me/regulyar_bot?start=hvost', exists)).toBe('hvost');
    expect(inviteCodeFrom('t.me/regulyar_bot?start=hvost', exists)).toBe('hvost');
    expect(inviteCodeFrom('https://regulyar.example/s/hvost?t=abc', exists)).toBe('hvost');
    expect(inviteCodeFrom('  hvost ', exists)).toBe('hvost');
    expect(inviteCodeFrom('подтверждаю', exists)).toBeNull();
    expect(inviteCodeFrom('https://t.me/regulyar_bot?start=unknown', exists)).toBeNull();
  });
});
