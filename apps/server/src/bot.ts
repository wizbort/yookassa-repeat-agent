// Telegram bot (grammY, long polling). Every buyer screen also exists in the web app,
// because Telegram is throttled in Russia; the bot is a convenient channel, not the only one.
import { Bot, InlineKeyboard, InputFile, Keyboard, type Context } from 'grammy';
import QRCode from 'qrcode';
import type { ShopCategory } from '@regulyar/core';
import { handleAction, handleText } from './actions.ts';
import type { Button, Ctx } from './ctx.ts';
import { buyerByTelegram, many, mandateById, one, productById, type MandateRow, type ShopRow } from './db/repo.ts';
import { mandateAction } from './flow.ts';
import { buyerToken } from './auth.ts';
import { demoPastPurchase } from './seed.ts';
import { buyerShops, createShop, dashboard, hasContact, HttpError, joinShop, setContact } from './shops.ts';
import { rub, ruDate } from './util.ts';

type Draft = { name?: string; category?: ShopCategory; token?: string; stockMode?: 'auto' | 'manual' };
type State =
  | { kind: 'contact'; shopId?: string }
  | { kind: 'budget'; mandateId: string }
  | { kind: 'shop'; step: 'name' | 'category' | 'token' | 'stock' | 'catalog'; draft: Draft };

const MENU = new Keyboard().text('Мои магазины').text('Мои поручения').resized();
const CATS: [ShopCategory, string][] = [
  ['pets', 'Зоотовары'],
  ['water', 'Вода'],
  ['coffee', 'Кофе'],
  ['supplements', 'БАДы, спортпит'],
  ['other', 'Другое'],
];
const DEMO_CSV = `название;цена;категория\nКофе в зёрнах, свежая обжарка, 1 кг;1890;Кофе\nКофе в зёрнах, свежая обжарка, 250 г;590;Кофе\nФильтры бумажные, 100 шт;290;Аксессуары`;

// Telegram rejects buttons pointing to localhost; such links go into the text instead.
const publicLink = (url: string) => /^https?:\/\//.test(url) && !/\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(url);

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

const fallbackLinks = (rows: Button[][] = []) =>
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

export async function startBot(ctx: Ctx, token: string) {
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
    async shop(shop, text, buttons) {
      if (shop.ownerTelegramId) await bot.api.sendMessage(shop.ownerTelegramId, `«${shop.name}»: ${text}${fallbackLinks(buttons)}`, { reply_markup: keyboard(buttons) });
    },
  };

  const buyerOf = (c: Context) => (c.from ? buyerByTelegram(ctx.db, c.from.id) : undefined);
  const ownedShops = (tg: number) => many<ShopRow>(ctx.db, 'SELECT * FROM shops WHERE owner_telegram_id = ? ORDER BY created_at', tg);
  const askContact = (c: Context, shopId?: string) => {
    states.set(c.chat!.id, { kind: 'contact', shopId });
    const text = ctx.config.demoMode ? 'Для чека нужен email — подойдёт любой, это тест. Напишите его в ответ.' : 'Для чека 54-ФЗ нужен email или телефон — спросим один раз. Напишите email или нажмите кнопку.';
    return c.reply(text, {
      reply_markup: new Keyboard().requestContact('Отправить телефон').resized().oneTime(),
    });
  };

  /** DEMO_MODE step 1 of 3: who you are, what will happen, one button. */
  async function demoStep1(c: Context, buyerId: string, shopId: string, pastPurchase: boolean) {
    const shop = one<ShopRow>(ctx.db, 'SELECT * FROM shops WHERE id = ?', shopId)!;
    const what = shop.category === 'pets' ? 'корм' : shop.category === 'water' ? 'воду' : 'товар';
    const url = `${ctx.config.publicUrl}/s/${shop.inviteCode}`;
    const kb = url.startsWith('https://') ? new InlineKeyboard().webApp('Открыть витрину', url) : publicLink(webLink(ctx, shop.inviteCode, buyerId)) ? new InlineKeyboard().url('Открыть витрину', webLink(ctx, shop.inviteCode, buyerId)) : undefined;
    return c.reply(
      `Вы — покупатель магазина «${shop.name}»${pastPurchase ? '; для демо у вас уже есть покупка месяц назад' : ''}.\n` +
        `Регуляр заметит, что вы покупаете регулярно, и предложит привозить ${what}, когда заканчивается.\n` +
        `Шаг 1 из 3: купите ${what} на витрине. Тестовая карта 5555 5555 5555 4444, любой срок и CVC.` +
        (kb ? '' : `\nВитрина: ${webLink(ctx, shop.inviteCode, buyerId)}`),
      { reply_markup: kb },
    );
  }

  bot.command('start', async (c) => {
    const code = c.match?.trim();
    if (code) {
      try {
        const { buyer, shop } = joinShop(ctx, code, { telegramId: c.from!.id, name: c.from!.first_name });
        const demo = demoPastPurchase(ctx, buyer.id, shop.id);
        if (ctx.config.demoMode) {
          // the bot is the instruction: short messages, one next action each
          if (!hasContact(buyer)) return askContact(c, shop.id);
          return demoStep1(c, buyer.id, shop.id, demo);
        }
        await c.reply(
          `Вы подключены к «${shop.name}». Покупайте на витрине как обычно. Когда заметим, что вы берёте что-то регулярно, предложим поручение: привозить, когда заканчивается, в пределах бюджета.` +
            (demo ? '\n\nДля демо мы добавили вам одну прошлую покупку месяц назад — купите корм на витрине ещё раз, и агент предложит поручение. Тестовая карта: 5555 5555 5555 4444, любой срок в будущем, любой CVC.' : ''),
          { reply_markup: storefrontButton(ctx, shop, buyer.id) },
        );
        if (!hasContact(buyer)) return askContact(c);
        return c.reply('Меню внизу.', { reply_markup: MENU });
      } catch (e) {
        return c.reply(e instanceof HttpError ? e.message : 'Не получилось подключиться, попробуйте ещё раз.');
      }
    }
    if (buyerOf(c)) return c.reply('С возвращением! Меню внизу.', { reply_markup: MENU });
    return c.reply('Это Регуляр — повторные заказы в одно «да». Откройте ссылку-приглашение вашего магазина. Вы магазин? Наберите /shop.');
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

  bot.command('shop', async (c) => {
    const mine = ownedShops(c.from!.id);
    if (mine.length && c.match?.trim() !== 'new') {
      for (const s of mine) await c.reply(summary(ctx, s));
      return c.reply('Подключить ещё один магазин: /shop new');
    }
    states.set(c.chat.id, { kind: 'shop', step: 'name', draft: {} });
    return c.reply('Подключим магазин за минуту: название, категория, токен MCP ЮKassa и прайс. Как называется магазин?');
  });

  bot.command('dashboard', async (c) => {
    const mine = ownedShops(c.from!.id);
    if (!mine.length) return c.reply('У вас нет подключённых магазинов. /shop — подключить.');
    for (const s of mine) await c.reply(summary(ctx, s));
  });

  bot.on('callback_query:data', async (c) => {
    const data = c.callbackQuery.data;
    const chatId = c.chat?.id ?? c.from.id;
    try {
      if (data.startsWith('w:')) return await wizardButton(c, data);
      const buyer = buyerOf(c);
      if (data.endsWith(':budget')) {
        states.set(chatId, { kind: 'budget', mandateId: data.split(':')[1] });
        await c.answerCallbackQuery();
        return c.reply('Напишите бюджет в рублях: за раз и в месяц, например «3000 10000».');
      }
      const reply = await handleAction(ctx, data, data.startsWith('s:') ? { shopOwnerTelegramId: c.from.id } : { buyerId: buyer?.id ?? '-' });
      await c.answerCallbackQuery({ text: reply.slice(0, 190) });
      await c.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    } catch (e) {
      await c.answerCallbackQuery({ text: e instanceof HttpError ? e.message.slice(0, 190) : 'Не получилось, попробуйте ещё раз', show_alert: true });
    }
  });

  async function wizardButton(c: Context, data: string) {
    const st = states.get(c.chat!.id);
    await c.answerCallbackQuery();
    if (st?.kind !== 'shop') return;
    const [, field, value] = data.split(':');
    if (field === 'cat' && st.step === 'category') {
      st.draft.category = value as ShopCategory;
      st.step = 'token';
      return c.reply('Пришлите токен MCP ЮKassa (личный кабинет → Интеграция). Сообщение с токеном сразу удалим. Для демо напишите «пропустить».');
    }
    if (field === 'stock' && st.step === 'stock') {
      st.draft.stockMode = value === 'auto' ? 'auto' : 'manual';
      st.step = 'catalog';
      return c.reply('Пришлите прайс: CSV-файл или текст (название;цена;категория). ИИ разложит по категориям и извлечёт фасовку. Для примера напишите «демо».');
    }
  }

  async function finishShop(c: Context, draft: Draft, csv: string) {
    states.delete(c.chat!.id);
    const r = await createShop(ctx, { name: draft.name!, category: draft.category!, token: draft.token, stockMode: draft.stockMode, ownerTelegramId: c.from!.id, csv });
    await c.reply(
      `Готово! «${r.shop.name}»: ${r.catalog?.products.length ?? 0} товаров на витрине.\n` +
        `Ссылка для покупателей: ${r.inviteUrl}\nВеб-версия (если Telegram тормозит): ${r.shop.webUrl}\n` +
        `Кабинет: ${ctx.config.publicUrl}/shop/${r.shop.id}\nКлюч кабинета (показываем один раз, сохраните): ${r.adminToken}`,
    );
    const png = await QRCode.toBuffer(r.inviteUrl, { width: 512, margin: 2 });
    await c.replyWithPhoto(new InputFile(png, 'qr.png'), { caption: 'QR для чека, упаковки или кассы' });
  }

  bot.on('message:contact', async (c) => {
    const buyer = buyerOf(c);
    if (!buyer) return;
    setContact(ctx, buyer.id, { phone: c.message.contact.phone_number });
    const st = states.get(c.chat.id);
    states.delete(c.chat.id);
    if (ctx.config.demoMode && st?.kind === 'contact' && st.shopId) return demoStep1(c, buyer.id, st.shopId, true);
    return c.reply('Спасибо, чеки будут приходить на этот номер.', { reply_markup: MENU });
  });

  bot.on('message:document', async (c) => {
    const st = states.get(c.chat.id);
    if (st?.kind !== 'shop' || st.step !== 'catalog') return c.reply('Файл не ждали. Подключить магазин: /shop');
    const doc = c.message.document;
    if ((doc.file_size ?? 0) > 2_000_000) return c.reply('Файл больше 2 МБ — пришлите CSV поменьше.');
    if (!/\.(csv|txt)$/i.test(doc.file_name ?? '')) return c.reply('Пока понимаем CSV (Excel → «Сохранить как CSV»).');
    const file = await c.getFile();
    const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
    try {
      await finishShop(c, st.draft, await res.text());
    } catch (e) {
      states.set(c.chat.id, st);
      await c.reply(e instanceof HttpError ? e.message : 'Не получилось прочитать прайс.');
    }
  });

  bot.on('message:text', async (c) => {
    const text = c.message.text.trim();
    const st = states.get(c.chat.id);
    const buyer = buyerOf(c);
    try {
      if (st?.kind === 'contact' && buyer) {
        setContact(ctx, buyer.id, text.includes('@') ? { email: text } : { phone: text });
        states.delete(c.chat.id);
        if (ctx.config.demoMode && st.shopId) return demoStep1(c, buyer.id, st.shopId, true);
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
      if (st?.kind === 'shop') return await wizardText(c, st, text);
      if (buyer) return c.reply(await handleText(ctx, buyer.id, text));
      return c.reply('Откройте ссылку-приглашение магазина, чтобы подключиться. Магазинам — /shop.');
    } catch (e) {
      return c.reply(e instanceof HttpError ? e.message : 'Что-то пошло не так, попробуйте ещё раз.');
    }
  });

  async function wizardText(c: Context, st: Extract<State, { kind: 'shop' }>, text: string) {
    if (st.step === 'name') {
      st.draft.name = text.slice(0, 80);
      st.step = 'category';
      const kb = new InlineKeyboard();
      CATS.forEach(([v, label], i) => (kb.text(label, `w:cat:${v}`), i % 2 ? kb.row() : kb));
      return c.reply('Категория:', { reply_markup: kb });
    }
    if (st.step === 'token') {
      st.draft.token = /^пропуст/i.test(text) ? '' : text;
      await c.api.deleteMessage(c.chat!.id, c.message!.message_id).catch(() => {});
      st.step = 'stock';
      return c.reply(`${st.draft.token ? 'Токен сохранён в зашифрованном виде.' : 'Без токена — демо-режим.'} Как подтверждаем наличие перед списанием?`, {
        reply_markup: new InlineKeyboard().text('МойСклад — автоматически', 'w:stock:auto').row().text('Подтверждаю вручную в боте', 'w:stock:manual'),
      });
    }
    if (st.step === 'catalog') return finishShop(c, st.draft, /^демо$/i.test(text) ? DEMO_CSV : text);
    return c.reply('Нажмите одну из кнопок выше.');
  }

  bot.catch((err) => console.error('bot error', err.error));
  void bot.start({ onStart: (me) => console.log(`bot @${me.username} polling`) });
  return bot;
}

function summary(ctx: Ctx, shop: ShopRow) {
  const d = dashboard(ctx, shop.id);
  const top = d.forecastDemand.slice(0, 3).map((p) => `• ${p.title}: ${p.qty} ${p.unit} на ${rub(p.revenue)}`).join('\n');
  return (
    `«${shop.name}»\nПокупателей с поручениями: ${d.regularBuyers.filter((b) => b.mandateStatus === 'active').length}\n` +
    `Прогноз выручки по поручениям на 30 дней: ${rub(d.forecastRevenue)}\n` +
    (top ? `Спрос на 30 дней (для закупки):\n${top}\n` : '') +
    `Ближайших заказов: ${d.upcomingOrders.length}` +
    (d.pendingStock.length ? `\nЖдут подтверждения наличия: ${d.pendingStock.length}` : '') +
    (d.lostByStockTimeout.text ? `\n${d.lostByStockTimeout.text}` : '') +
    `\nСсылка-приглашение: ${d.shop.inviteUrl}\nКабинет: ${ctx.config.publicUrl}/shop/${shop.id}`
  );
}
