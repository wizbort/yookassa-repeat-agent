// Buyer: Telegram Mini App initData (HMAC with the bot token) or a link token signed with APP_SECRET.
// Shop: admin token returned once at creation, only its hash is stored.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { Ctx } from './ctx.ts';
import { buyerById, buyerByTelegram, shopById } from './db/repo.ts';
import { HttpError } from './errors.ts';

const b64 = (b: Buffer) => b.toString('base64url');
const sign = (data: string, secret: string) => b64(createHmac('sha256', secret).update(data).digest());
// Constant-time compare; byte lengths are checked first (timingSafeEqual throws on a mismatch, e.g. non-ASCII input).
const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

// Expiry is wall-clock time, never the demo clock (fast-forwarding must not expire links).
export function buyerToken(buyerId: string, secret: string, now = new Date(), ttlDays = 30) {
  const exp = Math.floor(now.getTime() / 1000) + ttlDays * 86_400;
  return `${buyerId}.${exp}.${sign(`buyer:${buyerId}.${exp}`, secret)}`;
}

export function verifyBuyerToken(token: string, secret: string, now = new Date()): string | null {
  const [id, exp, sig] = token.split('.');
  if (!id || !exp || !sig || !same(sig, sign(`buyer:${id}.${exp}`, secret))) return null;
  return Number(exp) * 1000 > now.getTime() ? id : null;
}

/** https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app */
export function verifyInitData(initData: string, botToken: string, now = new Date(), maxAgeSec = 86_400): { id: number; first_name?: string } | null {
  if (!botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const check = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', key).update(check).digest('hex');
  if (!same(expected, hash)) return null;
  if (now.getTime() / 1000 - Number(params.get('auth_date')) > maxAgeSec) return null;
  try {
    return JSON.parse(params.get('user') ?? 'null');
  } catch {
    return null;
  }
}

export const newAdminToken = () => b64(randomBytes(24));
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

const bearer = (req: FastifyRequest) => /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];

/** Telegram user from initData, if the request came from the Mini App. */
export function telegramUser(ctx: Ctx, req: FastifyRequest) {
  const initData = req.headers['x-telegram-init-data'];
  return typeof initData === 'string' ? verifyInitData(initData, ctx.config.botToken) : null;
}

/** The buyer is identified by the request's auth, never by the body. */
export function buyerFrom(ctx: Ctx, req: FastifyRequest, required = true) {
  const tg = telegramUser(ctx, req);
  let buyer = tg ? buyerByTelegram(ctx.db, tg.id) : undefined;
  const t = bearer(req);
  if (!buyer && t) {
    const id = verifyBuyerToken(t, ctx.config.appSecret);
    buyer = id ? buyerById(ctx.db, id) : undefined;
  }
  if (!buyer && required) throw new HttpError(401, 'Нет доступа — откройте ссылку из бота ещё раз');
  return buyer;
}

/** Cabinet routes: Bearer admin token of this shop. */
export function requireShopAdmin(ctx: Ctx, req: FastifyRequest, shopId: string) {
  const shop = shopById(ctx.db, shopId);
  if (!shop) throw new HttpError(404, 'Магазин не найден');
  const t = bearer(req);
  if (!t || !shop.adminTokenHash || !same(hashToken(t), shop.adminTokenHash)) throw new HttpError(401, 'Нужен ключ кабинета магазина');
  return shop;
}

// ponytail: in-memory sliding window per process; move to Redis if the API runs on several nodes.
const hits = new Map<string, number[]>();

/** At most `perMinute` calls per key (IP or buyer) in the last 60 s, else 429. */
export function rateLimit(key: string, perMinute: number) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= perMinute) throw Object.assign(new HttpError(429, 'Слишком часто, подождите минуту'), { retryAfter: 60 });
  recent.push(now);
  hits.set(key, recent);
}
