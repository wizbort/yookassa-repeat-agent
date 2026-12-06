// Buyer bot (grammY, long polling). Every buyer screen also exists in the web app, because Telegram
// is throttled in Russia; the bot is a convenient channel, not the only one. Shops use shopbot.ts.
import { Bot, InlineKeyboard, Keyboard, type Context } from 'grammy';
import { handleAction, handleText } from './actions.ts';
import { logEvent, type Button, type Ctx } from './ctx.ts';
import { buyerByTelegram, many, mandateById, one, productById, shopByInvite, type MandateRow, type ShopRow } from './db/repo.ts';
import { mandateAction } from './flow.ts';
import { buyerToken } from './auth.ts';
import { demoPastPurchase } from './seed.ts';
import { buyerShops, demoStep1Text, hasContact, HttpError, joinShop, setContact } from './shops.ts';
import { rub, ruDate } from './util.ts';

type State = { kind: 'contact'; shopId?: string; again?: string | null } | { kind: 'budget'; mandateId: string };

const MENU = new Keyboard().text('Мои магазины').text('Мои поручения').resized();

// Telegram rejects buttons pointing to localhost; such links go into the text instead.
export const publicLink = (url: string) => /^https?:\/\//.test(url) && !/\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(url);

export function keyboard(rows: Button[][] = []) {
  const kb = new InlineKeyboard();
  let any = false;
  for (const row of rows) {
    for (const b of row) {
      if (b.data) kb.text(b.text, b.data), (any = true);
      else if (b.url && publicLink(b.url)) kb.url(b.text, b.url), (any = true);
    }
    kb.row();
  }
  return any ? kb : undefined;
}

export const fallbackLinks = (rows: Button[][] = []) =>
  rows.flat().filter((b) => b.url && !publicLink(b.url)).map((b) => `\n${b.text}: ${b.url}`).join('');

/** Web link with a signed buyer token: works outside Telegram too (Telegram is throttled in Russia). */
const webLink = (ctx: Ctx, inviteCode: string, buyerId: string) =>
  `${ctx.config.publicUrl}/s/${inviteCode}?t=${buyerToken(buyerId, ctx.config.appSecret)}`;

function storefrontButton(ctx: Ctx, shop: { inviteCode: string; name: string }, buyerId: string) {
  const kb = new InlineKeyboard();
  const mini = `${ctx.config.publicUrl}/s/${shop.inviteCode}`;
  if (mini.startsWith('https://')) kb.webApp(`Витрина «${shop.name}»`, mini).row();
  const web = webLink(ctx, shop.inviteCode, buyerId);
  return publicLink(web) ? kb.url('Открыть в браузере', web) : mini.startsWith('https://') ? kb : undefined;
}

export async function startBuyerBot(ctx: Ctx, token: string) {
  const bot = new Bot(token);
  try {
    const me = await bot.api.getMe();
    ctx.config.botUsername ||= me.username ?? "";
  } catch (e) {
    console.warn(`Telegram unavailable (${e}); bot disabled, the web app keeps working`);
    return null;
  }
  const states = new Map<number, State>();

  ctx.notifier = {
    async buyer(buyer, text, buttons) {
      if (buyer.telegramId) await bot.api.sendMessage(buyer.telegramId, text + fallbackLinks(buttons), { reply_markup: keyboard(buttons) });
    },
    // shop owners get operational messages from the shop bot (started first), not from this one
    shop: ctx.notifier.shop,
  };

  const buyerOf = (c: Context) => (c.from ? buyerByTelegram(ctx.db, c.from.id) : undefined);
  const askContact = (c: Context, shopId?: string, again?: string | null) => {
    states.set(c.chat!.id, { kind: 'contact', shopId, again });
    const text = `Для чека нужен email или телефон — напишите email или нажмите «Отправить телефон».${ctx.config.demoMode ? ' Для теста подойдёт любой email.' : ''}`;
    return c.reply(text, {
      reply_markup: new Keyboard().requestContact('Отправить телефон').resized().oneTime(),
    });
  };

  /** DEMO_MODE step 1 of 3: who you are, what will happen, one button. */
  async function demoStep1(c: Context, buyerId: string, shopId: string, again: string | null) {
    const shop = one<ShopRow>(ctx.db, 'SELECT * FROM shops WHERE id = ?', shopId)!;
    const url = `${ctx.config.publicUrl}/s/${shop.inviteCode}`;
    const kb = url.startsWith('https://') ? new InlineKeyboard().webApp('Открыть витрину', url) : publicLink(webLink(ctx, shop.inviteCode, buyerId)) ? new InlineKeyboard().url('Открыть витрину', webLink(ctx, shop.inviteCode, buyerId)) : undefined;
    const text = demoStep1Text(shop, again);
    // the web inbox shows the same step
    logEvent(ctx, 'agent', 'message.buyer', '', { text, buttons: [[{ text: 'Открыть витрину', url }]] }, { buyerId, shopId });
    return c.reply(text + (kb ? '' : `\nВитрина: ${webLink(ctx, shop.inviteCode, buyerId)}`), { reply_markup: kb });
  }

  /** Joins a shop by its invite code: /start <code>, a pasted link or code, or the demo button. */
  async function joinByCode(c: Context, code: string) {
    try {
      const { buyer, shop } = joinShop(ctx, code, { telegramId: c.from!.id, name: c.from!.first_name });
      const demo = demoPastPurchase(ctx, buyer.id, shop.id);
      if (ctx.config.demoMode) {
        // the bot is the instruction: short messages, one next action each
        if (!hasContact(buyer)) return askContact(c, shop.id, demo);
        return demoStep1(c, buyer.id, shop.id, demo);
      }
      await c.reply(
        `Вы подключены к «${shop.name}». Покупайте на витрине как обычно. Когда заметим, что вы берёте что-то регулярно, предложим поручение: привозить, когда заканчивается, в пределах бюджета.`,
        { reply_markup: storefrontButton(ctx, shop, buyer.id) },
      );
      if (!hasContact(buyer)) return askContact(c);
      return c.reply('Меню внизу.', { reply_markup: MENU });
    } catch (e) {
      return c.reply(e instanceof HttpError ? e.message : 'Не получилось подключиться, попробуйте ещё раз.');
    }
  }

  const askForLink = (c: Context) =>
    c.reply(
      `Пришлите ссылку на ваш магазин — тот, где вы обычно покупаете. Её дают магазины: на кассе, в чеке или в чате. Ссылка вида t.me/${ctx.config.botUsername || 'regulyar_bot'}?start=…`,
      { reply_markup: ctx.config.demoMode ? new InlineKeyboard().text('Демо-магазин «Хвост и Миска»', 'j:hvost') : undefined },
    );

  bot.command('start', async (c) => {
    const code = c.match?.trim();
    if (code) return joinByCode(c, code);
    const buyer = buyerOf(c);
    if (buyer && buyerShops(ctx, buyer.id).length) return c.reply('С возвращением! Меню внизу.', { reply_markup: MENU });
    return askForLink(c);
  });

  bot.hears('Мои магазины', async (c) => {
    const buyer = buyerOf(c);
    if (!buyer) return c.reply('Вы пока не подключены ни к одному магазину — откройте ссылку-приглашение.');
    const shops = buyerShops(ctx, buyer.id);
    if (!shops.length) return c.reply('Магазинов пока нет.');
    for (const s of shops) {
      const kb = storefrontButton(ctx, s, buyer.id);
      await c.reply(`«${s.name}»${kb ? '' : `\nВитрина: ${webLink(ctx, s.inviteCode, buyer.id)}`}`, { reply_markup: kb });
    }
  });

  bot.hears('Мои поручения', async (c) => {
    const buyer = buyerOf(c);
    if (!buyer) return c.reply('Поручений пока нет.');
    const list = many<MandateRow & { shopName: string }>(
      ctx.db,
      `SELECT m.*, s.name AS shop_name FROM mandates m JOIN shops s ON s.id = m.shop_id WHERE m.buyer_id = ? AND m.status != 'cancelled'`,
      buyer.id,
    );
    if (!list.length) return c.reply('Поручений пока нет. Предложим, когда заметим регулярные покупки.');
    const STATUS = { proposed: 'предложено', active: 'действует', paused: 'на паузе', cancelled: 'отменено' };
    for (const m of list) {
      const items = m.items.map((i) => `${productById(ctx.db, i.productId)?.title} × ${i.qty}`).join(', ');
      const kb = new InlineKeyboard();
      if (m.status === 'proposed') kb.text('Создать поручение', `m:${m.id}:accept`).text('Бюджет', `m:${m.id}:budget`);
      if (m.status === 'active') kb.text('Пауза', `m:${m.id}:pause`).text('Бюджет', `m:${m.id}:budget`);
      if (m.status === 'paused') kb.text('Возобновить', `m:${m.id}:resume`);
      kb.text('Отменить', `m:${m.id}:cancel`);
      await c.reply(
        `«${m.shopName}» — ${STATUS[m.status]}\n${items}\nБюджет: до ${rub(m.budgetPerOrder)} за раз, до ${rub(m.budgetPerMonth)} в месяц` +
          (m.nextOrderAt && m.status === 'active' ? `\nСледующий заказ — около ${ruDate(m.nextOrderAt)}` : '') +
          (m.intervalDays ? `\nИнтервал ~${Math.round(m.intervalDays)} дн. (по вашим покупкам и ответам)` : ''),
        { reply_markup: kb },
      );
    }
  });


  bot.on('callback_query:data', async (c) => {
    const data = c.callbackQuery.data;
    const chatId = c.chat?.id ?? c.from.id;
    try {
      if (data.startsWith('j:')) {
        await c.answerCallbackQuery();
        return await joinByCode(c, data.slice(2));
      }
      const buyer = buyerOf(c);
      if (data.endsWith(':budget')) {
        states.set(chatId, { kind: 'budget', mandateId: data.split(':')[1] });
        await c.answerCallbackQuery();
        return c.reply('Напишите бюджет в рублях: за раз и в месяц, например «3000 10000».');
      }
      const reply = await handleAction(ctx, data, { buyerId: buyer?.id ?? '-' });
      await c.answerCallbackQuery({ text: reply.slice(0, 190) });
      await c.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    } catch (e) {
      await c.answerCallbackQuery({ text: e instanceof HttpError ? e.message.slice(0, 190) : 'Не получилось, попробуйте ещё раз', show_alert: true });
    }
  });


  bot.on('message:contact', async (c) => {
    const buyer = buyerOf(c);
    if (!buyer) return;
    setContact(ctx, buyer.id, { phone: c.message.contact.phone_number });
    const st = states.get(c.chat.id);
    states.delete(c.chat.id);
    if (ctx.config.demoMode && st?.kind === 'contact' && st.shopId) return demoStep1(c, buyer.id, st.shopId, st.again ?? null);
    return c.reply('Спасибо, чеки будут приходить на этот номер.', { reply_markup: MENU });
  });


  bot.on('message:text', async (c) => {
    const text = c.message.text.trim();
    const st = states.get(c.chat.id);
    const buyer = buyerOf(c);
    try {
      if (st?.kind === 'contact' && buyer) {
        setContact(ctx, buyer.id, text.includes('@') ? { email: text } : { phone: text });
        states.delete(c.chat.id);
        if (ctx.config.demoMode && st.shopId) return demoStep1(c, buyer.id, st.shopId, st.again ?? null);
        return c.reply('Спасибо, чеки будут приходить туда.', { reply_markup: MENU });
      }
      if (st?.kind === 'budget' && buyer) {
        const [perOrder, perMonth] = (text.match(/\d[\d\s]*/g) ?? []).map((s) => Number(s.replace(/\s/g, '')) * 100);
        if (!perOrder || !perMonth) return c.reply('Нужно два числа, например «3000 10000».');
        const m = mandateById(ctx.db, st.mandateId);
        if (!m || m.buyerId !== buyer.id) return states.delete(c.chat.id);
        await mandateAction(ctx, m.id, m.status === 'proposed' ? 'accept' : 'edit', { budgetPerOrder: perOrder, budgetPerMonth: perMonth });
        states.delete(c.chat.id);
        return c.reply(`Бюджет: до ${rub(perOrder)} за раз, до ${rub(perMonth)} в месяц.`);
      }
      // a pasted invite link or bare code joins that shop, same as /start <code>
      const code = inviteCodeFrom(text, (x) => !!shopByInvite(ctx.db, x));
      if (code) return await joinByCode(c, code);
      if (buyer) return c.reply(await handleText(ctx, buyer.id, text));
      return askForLink(c);
    } catch (e) {
      return c.reply(e instanceof HttpError ? e.message : 'Что-то пошло не так, попробуйте ещё раз.');
    }
  });


  bot.catch((err) => console.error('bot error', err.error));
  void bot.start({ onStart: (me) => console.log(`buyer bot @${me.username} polling`) });
  return bot;
}

/** Invite code from «t.me/<bot>?start=CODE», a web link «…/s/CODE» or a bare code, if such a shop exists. */
export function inviteCodeFrom(text: string, exists: (code: string) => boolean): string | null {
  const t = text.trim();
  const m = /[?&]start=([\w-]{3,64})/.exec(t) ?? /\/s\/([\w-]{3,64})/.exec(t);
  const code = m?.[1] ?? (/^[\w-]{3,64}$/.test(t) ? t : null);
  return code && exists(code) ? code : null;
}
