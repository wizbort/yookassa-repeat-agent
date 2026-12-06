// Shop bot: a separate Telegram bot for shop owners. Buyers never see shop setup, and owners get
// operational messages (stock confirmation, new mandates, failed charges) apart from their own shopping.
import { Bot, InlineKeyboard, InputFile, type Context } from 'grammy';
import QRCode from 'qrcode';
import type { ShopCategory } from '@regulyar/core';
import { handleAction } from './actions.ts';
import { fallbackLinks, keyboard, publicLink } from './bot.ts';
import type { Ctx } from './ctx.ts';
import { many, type ShopRow } from './db/repo.ts';
import { SAMPLE_ROWS } from './demo-fixtures/inputs.ts';
import { createShop, dashboard, HttpError, type RawRow } from './shops.ts';
import { rub, ruDate } from './util.ts';

type Draft = { name?: string; category?: ShopCategory; token?: string; stockMode?: 'auto' | 'manual'; checked?: string };
type State = { step: 'name' | 'category' | 'token' | 'stock' | 'catalog'; draft: Draft };

const CATS: [ShopCategory, string][] = [
  ['pets', 'Зоотовары'],
  ['water', 'Вода'],
  ['coffee', 'Кофе'],
  ['supplements', 'БАДы, спортпит'],
  ['other', 'Другое'],
];

export async function startShopBot(ctx: Ctx, token: string) {
  const bot = new Bot(token);
  try {
    const me = await bot.api.getMe();
    ctx.config.shopBotUsername ||= me.username ?? '';
  } catch (e) {
    console.warn(`shop bot unavailable (${e}); shop messages stay in the web cabinet`);
    return null;
  }
  const states = new Map<number, State>();

  ctx.notifier.shop = async (shop, text, buttons) => {
    if (shop.ownerTelegramId) await bot.api.sendMessage(shop.ownerTelegramId, `«${shop.name}»: ${text}${fallbackLinks(buttons)}`, { reply_markup: keyboard(buttons) });
  };

  const owned = (tg: number) => many<ShopRow>(ctx.db, 'SELECT * FROM shops WHERE owner_telegram_id = ? ORDER BY created_at', tg);
  const cabinetUrl = (shopId: string, key?: string) => `${ctx.config.publicUrl}/shop/${shopId}${key ? `?key=${encodeURIComponent(key)}` : ''}`;

  const begin = (c: Context) => {
    states.set(c.chat!.id, { step: 'name', draft: {} });
    return c.reply('Подключим магазин за минуту: название, категория, ключ ЮKassa и прайс.\nКак называется магазин?');
  };

  /** Token check = get_payments; shows «Ключ проверен, найдено N платежей». */
  async function checkToken(token: string) {
    const page = await ctx.ports.yookassa(token).getPayments({ limit: 100 });
    return `${page.items.length}${page.nextCursor ? '+' : ''}`;
  }

  bot.command('start', async (c) => {
    const mine = owned(c.from!.id);
    if (!mine.length) return begin(c);
    for (const s of mine) await c.reply(summary(ctx, s), { reply_markup: cabinetButton(cabinetUrl(s.id)) });
    return c.reply('Подключить ещё один магазин?', { reply_markup: new InlineKeyboard().text('Подключить магазин', 'w:new') });
  });

  bot.command('dashboard', async (c) => {
    const mine = owned(c.from!.id);
    if (!mine.length) return c.reply('У вас пока нет магазинов. /start — подключить.');
    for (const s of mine) await c.reply(summary(ctx, s), { reply_markup: cabinetButton(cabinetUrl(s.id)) });
  });

  bot.on('callback_query:data', async (c) => {
    const data = c.callbackQuery.data;
    try {
      if (data.startsWith('w:')) return await wizardButton(c, data);
      const reply = await handleAction(ctx, data, { shopOwnerTelegramId: c.from.id });
      await c.answerCallbackQuery({ text: reply.slice(0, 190) });
      await c.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    } catch (e) {
      await c.answerCallbackQuery({ text: e instanceof HttpError ? e.message.slice(0, 190) : 'Не получилось, попробуйте ещё раз', show_alert: true });
    }
  });

  async function wizardButton(c: Context, data: string) {
    await c.answerCallbackQuery();
    if (data === 'w:new') return begin(c);
    const st = states.get(c.chat!.id);
    if (!st) return c.reply('Начните заново: /start');
    const [, field, value] = data.split(':');
    if (field === 'cat' && st.step === 'category') {
      st.draft.category = value as ShopCategory;
      st.step = 'token';
      const kb = ctx.config.demoMode ? new InlineKeyboard().text('Нет токена — тестовый магазин', 'w:test') : undefined;
      return c.reply('Пришлите ключ MCP ЮKassa (личный кабинет → Интеграция). Сообщение с ключом сразу удалим.', { reply_markup: kb });
    }
    if (field === 'test' && st.step === 'token' && ctx.config.demoMode) {
      st.draft.token = '';
      let checked = '';
      try {
        if (ctx.config.defaultMcpToken && ctx.ports.isLive(ctx.config.defaultMcpToken)) checked = await checkToken(ctx.config.defaultMcpToken);
      } catch {
        /* the demo goes on without the count */
      }
      return askStock(c, st, checked ? `Тестовый магазин ЮKassa: ключ проверен, найдено ${checked} платежей.` : 'Тестовый магазин ЮKassa.');
    }
    if (field === 'stock' && st.step === 'stock') {
      st.draft.stockMode = value === 'auto' ? 'auto' : 'manual';
      st.step = 'catalog';
      return c.reply('Пришлите прайс: CSV-файл или текст (название;цена;категория). ИИ наведёт порядок: названия, фасовка, дубли, данные для чека.', {
        reply_markup: new InlineKeyboard().text('Взять пример', 'w:sample'),
      });
    }
    if (field === 'sample' && st.step === 'catalog') return finish(c, st, { rows: SAMPLE_ROWS });
  }

  function askStock(c: Context, st: State, intro: string) {
    st.step = 'stock';
    return c.reply(`${intro}\nКак подтверждаем наличие перед списанием?`, {
      reply_markup: new InlineKeyboard().text('МойСклад — автоматически', 'w:stock:auto').row().text('Подтверждаю вручную в боте', 'w:stock:manual'),
    });
  }

  async function finish(c: Context, st: State, price: { rows?: RawRow[]; csv?: string }) {
    await c.reply('ИИ разбирает прайс…');
    const r = await createShop(ctx, { name: st.draft.name!, category: st.draft.category!, token: st.draft.token, stockMode: st.draft.stockMode, ownerTelegramId: c.from!.id, ...price });
    states.delete(c.chat!.id);
    const products = r.catalog?.products ?? [];
    const renamed = products.filter((p) => p.sourceTitle).slice(0, 3);
    const merged = (r.catalog?.warnings ?? []).filter((w) => /объединили/.test(w.message)).length;
    await c.reply(
      `ИИ собрал витрину: ${products.length} товаров${merged ? `, ${merged} дубл. объединено` : ''}.\n` +
        renamed.map((p) => `было: ${p.sourceTitle}\nстало: ${p.title}`).join('\n\n'),
    );
    const png = await QRCode.toBuffer(r.inviteUrl, { width: 1024, margin: 2 });
    await c.replyWithPhoto(new InputFile(png, `regulyar-qr-${r.shop.inviteCode}.png`), {
      caption: `Ссылка для покупателей: ${r.inviteUrl}\nQR — на чек, упаковку или кассу.`,
    });
    const url = cabinetUrl(r.shop.id, r.adminToken);
    return c.reply(`Кабинет магазина: прогноз спроса, поручения, витрина.${publicLink(url) ? '' : `\n${url}`}\nКлюч кабинета (показываем один раз): ${r.adminToken}`, {
      reply_markup: cabinetButton(url),
    });
  }

  function cabinetButton(url: string) {
    if (url.startsWith('https://')) return new InlineKeyboard().webApp('Открыть кабинет', url);
    return publicLink(url) ? new InlineKeyboard().url('Открыть кабинет', url) : undefined;
  }

  bot.on('message:document', async (c) => {
    const st = states.get(c.chat.id);
    if (st?.step !== 'catalog') return c.reply('Файл не ждали. Подключить магазин: /start');
    const doc = c.message.document;
    if ((doc.file_size ?? 0) > 2_000_000) return c.reply('Файл больше 2 МБ — пришлите CSV поменьше.');
    if (!/\.(csv|txt)$/i.test(doc.file_name ?? '')) return c.reply('Пока понимаем CSV (Excel → «Сохранить как CSV»).');
    const file = await c.getFile();
    const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
    try {
      await finish(c, st, { csv: await res.text() });
    } catch (e) {
      await c.reply(e instanceof HttpError ? e.message : 'Не получилось прочитать прайс.');
    }
  });

  bot.on('message:text', async (c) => {
    const text = c.message.text.trim();
    const st = states.get(c.chat.id);
    try {
      if (!st) return c.reply('/start — подключить магазин, /dashboard — сводка по магазинам.');
      if (st.step === 'name') {
        st.draft.name = text.slice(0, 80);
        st.step = 'category';
        const kb = new InlineKeyboard();
        CATS.forEach(([v, label], i) => (kb.text(label, `w:cat:${v}`), i % 2 ? kb.row() : kb));
        return c.reply('Категория:', { reply_markup: kb });
      }
      if (st.step === 'token') {
        await c.api.deleteMessage(c.chat.id, c.message.message_id).catch(() => {});
        let n: string;
        try {
          n = ctx.ports.isLive(text) ? await checkToken(text) : '0';
        } catch {
          return c.reply('Ключ ЮKassa не подошёл — проверьте его в личном кабинете и пришлите ещё раз.');
        }
        st.draft.token = text;
        return askStock(c, st, `Ключ проверен: ЮKassa отвечает, найдено ${n} платежей. Ключ храним в зашифрованном виде.`);
      }
      if (st.step === 'catalog') return await finish(c, st, { csv: text });
      return c.reply('Нажмите одну из кнопок выше.');
    } catch (e) {
      return c.reply(e instanceof HttpError ? e.message : 'Что-то пошло не так, попробуйте ещё раз.');
    }
  });

  bot.catch((err) => console.error('shop bot error', err.error));
  void bot.start({ onStart: (me) => console.log(`shop bot @${me.username} polling`) });
  return bot;
}

export function summary(ctx: Ctx, shop: ShopRow) {
  const d = dashboard(ctx, shop.id);
  const next = d.nextMandateOrders.slice(0, 3).map((n) => `• ${ruDate(n.date!)} — ${n.buyerName}: ${n.products}, ${rub(n.total)}`).join('\n');
  return (
    `«${shop.name}»\nПокупателей с поручениями: ${d.regularBuyers.filter((b) => b.mandateStatus === 'active').length}\n` +
    `Выручка по поручениям впереди: ${rub(d.forecastRevenue)} (${d.forecastOrders} заказ.)\n` +
    (next ? `Ближайшие заказы по поручениям:\n${next}\n` : '') +
    (d.pendingStock.length ? `Ждут подтверждения наличия: ${d.pendingStock.length}\n` : '') +
    (d.lostByStockTimeout.text ? `${d.lostByStockTimeout.text}\n` : '') +
    `Ссылка-приглашение: ${d.shop.inviteUrl}`
  );
}
