// In-memory implementation of Api for VITE_MOCK=1 and the offline /demo fallback.
import type { Api, CatalogResult, Dashboard, DemoEvent, DemoTimeline, InboxMessage, Mandate, MandateView, Order, OrderAction, OrderView, Product, RawRow, ShopPublic } from './api';
import { ApiError } from './api';
import {
  BUYER,
  DAY,
  DEMO_START,
  INITIAL_EVENTS,
  PAY_ID,
  PRODUCTS,
  SCRIPT,
  SECOND_SHOP,
  SHOPS,
  initialMandates,
  iso,
  rub,
} from './mockData';
import { rub as fmtRub, contactText, date } from './format';

const wait = <T>(v: T, ms = 180): Promise<T> => new Promise((r) => setTimeout(() => r(structuredClone(v)), ms));

const PACK_RE = /(\d+(?:[.,]\d+)?)\s*(кг|г|л|мл|шт)(?![а-яё])/i;
const UNITS = { кг: 'kg', г: 'g', л: 'l', мл: 'l', шт: 'pcs' } as const;

/** Deterministic stand-in for the server's AI cleanup: price, pack size, duplicates. */
export function cleanRows(shopId: string, rows: RawRow[]): CatalogResult {
  const products: Product[] = [];
  const warnings: CatalogResult['warnings'] = [];
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    const n = i + 2; // header is row 1
    const cells = Object.entries(row);
    const find = (re: RegExp) => cells.find(([k]) => re.test(k))?.[1];
    const title = String(find(/назв|товар|наимен|title|name/i) ?? cells[0]?.[1] ?? '').trim();
    const rawPrice = find(/цен|стоим|price/i);
    const price = Number(String(rawPrice ?? '').replace(/[^\d,.]/g, '').replace(',', '.'));
    if (!title) return warnings.push({ row: n, message: 'Пустое название — строка пропущена' });
    if (!price) return warnings.push({ row: n, message: `«${title}»: нет цены — строка пропущена` });
    const key = title.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) return warnings.push({ row: n, message: `«${title}»: дубликат — объединили` });
    seen.add(key);
    const m = title.match(PACK_RE);
    const unitRu = m?.[2].toLowerCase() as keyof typeof UNITS | undefined;
    const value = m ? Number(m[1].replace(',', '.')) / (unitRu === 'мл' ? 1000 : 1) : 0;
    if (!m) warnings.push({ row: n, message: `«${title}»: фасовка не найдена — интервал посчитаем по покупкам` });
    products.push({
      id: `${shopId}_${n}`,
      shopId,
      sku: String(find(/арт|sku|код/i) ?? `R${n}`),
      title: title.charAt(0).toUpperCase() + title.slice(1),
      normalizedKey: key.replace(PACK_RE, '').trim(),
      packSize: m && unitRu ? { value, unit: UNITS[unitRu] } : null,
      price: Math.round(price * 100),
      inStock: !/нет|0/.test(String(find(/наличие|остат|stock/i) ?? 'да')),
      category: String(find(/катег|раздел|category/i) ?? 'Без категории'),
    });
  });
  return { products, warnings };
}

export function createMockApi(): Api {
  let shops = structuredClone(SHOPS);
  let products = structuredClone(PRODUCTS);
  let mandates = initialMandates();
  let clock = DEMO_START;
  let events: DemoEvent[] = [];
  let scriptPos = 0;
  let secondShopShown = false;
  let seq = 0;

  const toEvents = (list: typeof INITIAL_EVENTS, base: number): DemoEvent[] =>
    list.map(({ dayOffset, ...e }) => ({ ...e, id: `ev_${++seq}`, at: iso(base + dayOffset * DAY + seq * 60_000) }));
  const resetDemo = () => {
    clock = DEMO_START;
    scriptPos = 0;
    secondShopShown = false;
    events = toEvents(INITIAL_EVENTS, DEMO_START);
  };
  resetDemo();
  const timeline = (): DemoTimeline => ({ now: iso(clock), events });

  const shopOr404 = (id: string) => shops.find((s) => s.id === id || s.inviteCode === id) ?? fail(404, 'Магазин не найден');
  const mandateOr404 = (id: string) => mandates.find((m) => m.id === id) ?? fail(404, 'Поручение не найдено');
  const orderTotal = (m: MandateView) => m.items.reduce((s, i) => s + i.price * i.qty, 0);
  const shift = (m: MandateView, d: number) => {
    const next = Date.parse(m.nextOrderAt ?? iso(clock)) + d * DAY;
    m.nextOrderAt = iso(next);
    if (m.nextOrder) m.nextOrder.scheduledFor = m.nextOrderAt;
  };
  const byOrder = (orderId: string) => mandates.find((m) => m.nextOrder?.id === orderId) ?? fail(404, 'Заказ не найден');
  const asOrder = (m: MandateView, status: Order['status']): Order => ({
    id: m.nextOrder?.id ?? `order_${++seq}`,
    mandateId: m.id,
    shopId: m.shopId,
    buyerId: m.buyerId,
    items: m.items.map(({ productId, qty, price }) => ({ productId, qty, price })),
    total: orderTotal(m),
    status,
    scheduledFor: m.nextOrderAt ?? iso(clock),
    paymentId: status === 'paid' ? PAY_ID(7) : null,
    invoiceId: status === 'invoiced' ? 'inv_mock' : null,
    refundId: null,
    receiptStatus: status === 'paid' ? 'pending' : null, chargeRef: null, chargeStartedAt: null, remindedAt: null, stockDeadlineAt: null,
  });
  const nextCycle = (m: MandateView) => {
    shift(m, m.estimate.intervalDays);
    m.nextOrder = { id: `order_${++seq}`, total: orderTotal(m), status: 'scheduled', scheduledFor: m.nextOrderAt! };
  };

  const self: Api = {
    async createShop(input) {
      if (!input.name.trim()) fail(400, 'Укажите название магазина');
      if (!input.demoToken && input.token.trim().length < 8) fail(400, 'Ключ ЮKassa не похож на настоящий');
      const code = translit(input.name).slice(0, 12) || `shop${shops.length + 1}`;
      const shop: ShopPublic = {
        id: `shop_${code}_${++seq}`,
        name: input.name.trim(),
        category: input.category,
        taxSystemCode: 2,
        vatCode: 1,
        inviteCode: code,
        stockMode: 'manual',
        createdAt: iso(Date.now()),
        inviteUrl: `https://t.me/regulyar_bot?start=${code}`,
      };
      shops.push(shop);
      const catalog = input.priceList ? cleanRows(shop.id, input.priceList) : undefined;
      if (catalog) products.push(...catalog.products);
      return wait({ shop, inviteUrl: shop.inviteUrl, adminToken: `adm_${crypto.randomUUID()}`, catalog }, 500);
    },
    async uploadCatalog(shopId, rows) {
      shopOr404(shopId);
      const res = cleanRows(shopId, rows);
      products = products.filter((p) => p.shopId !== shopId).concat(res.products);
      return wait(res, 600);
    },
    async getDashboard(shopId) {
      return wait(dashboardFor(shopOr404(shopId), events));
    },
    async updateProduct(_shopId, productId, patch) {
      const p = products.find((x) => x.id === productId) ?? fail(404, 'Товар не найден');
      Object.assign(p, patch);
      return wait(p, 150);
    },
    async deleteProduct(_shopId, productId) {
      products = products.filter((x) => x.id !== productId);
      return wait({ ok: true as const }, 150);
    },
    async confirmStock(_shopId, orderId) {
      return wait({ ...(asOrder(initialMandates()[0], 'stock_confirmed')), id: orderId });
    },
    async getShopByInvite(code) {
      return wait(shopOr404(code));
    },
    async getMe() {
      return fail(404, 'Покупатель не найден');
    },
    async join(code, input) {
      if (!('contact' in input) || !contactText(input.contact)) fail(400, 'Нужен email или телефон — на него придёт чек');
      return wait({ buyer: { ...BUYER, name: input.name || BUYER.name, contact: input.contact }, shop: shopOr404(code), token: 'mock_buyer_token' });
    },
    async getBuyerShops() {
      return wait(shops.filter((s) => s.id === 'shop_hvost' || s.id === 'shop_rodnik'));
    },
    async getProducts(shopId) {
      return wait(products.filter((p) => p.shopId === shopOr404(shopId).id));
    },
    async getMandates() {
      return wait(mandates);
    },
    async checkout(input) {
      if (!input.items.length) fail(400, 'Корзина пуста');
      const orderId = `order_${++seq}`;
      const url = new URL(input.returnUrl);
      url.searchParams.set('paid', orderId);
      // Mock "YooKassa": straight back to the shop with a success flag.
      return wait({ orderId, paymentId: PAY_ID(8), confirmationUrl: url.toString() }, 400);
    },
    async orderAction(orderId, action, d) {
      const m = byOrder(orderId);
      const total = orderTotal(m);
      let message = '';
      let status: Order['status'] = 'scheduled';
      if (action === 'confirm') {
        if (total > m.budgetPerOrder || m.monthSpent + total > m.budgetPerMonth) {
          status = 'invoiced';
          message = `Сумма ${fmtRub(total)} выходит за бюджет — списывать не стали, отправили ссылку на оплату.`;
        } else {
          status = 'paid';
          m.monthSpent += total;
          message = `Наличие подтверждено. Списали ${fmtRub(total)} по сохранённой карте *4477, чек отправлен на a***@example.ru.`;
        }
        nextCycle(m);
      } else if (action === 'earlier') {
        m.estimate.intervalDays = Math.max(3, m.estimate.intervalDays - 3);
        shift(m, -2);
        message = `Привезём раньше — ${date(m.nextOrderAt!)}. Учли, что расход выше: интервал теперь ${m.estimate.intervalDays} дн.`;
      } else if (action === 'postpone') {
        const by = d ?? 7;
        m.estimate.intervalDays += 2;
        shift(m, by);
        message = `Перенесли на ${date(m.nextOrderAt!)}. Расход немного ниже — интервал ${m.estimate.intervalDays} дн.`;
      } else if (action === 'skip') {
        status = 'skipped';
        nextCycle(m);
        message = `Этот раз пропускаем, ничего не списываем. Следующий — ${date(m.nextOrderAt!)}.`;
      } else {
        status = 'cancelled';
        nextCycle(m);
        message = 'Заказ отменён, деньги не списаны.';
      }
      if (m.nextOrder && status === 'scheduled') m.nextOrder.status = 'reminded';
      return wait({ order: asOrder(m, status), mandate: m, message });
    },
    async mandate(id, command, body) {
      const m = mandateOr404(id);
      if (command === 'accept') {
        m.status = 'active';
        m.nextOrder ??= { id: `order_${++seq}`, total: orderTotal(m), status: 'scheduled', scheduledFor: m.nextOrderAt ?? iso(clock) };
      } else if (command === 'pause') m.status = m.status === 'paused' ? 'active' : 'paused';
      else if (command === 'cancel') {
        m.status = 'cancelled';
        m.nextOrder = null;
        m.nextOrderAt = null;
        m.paymentMethodId = null;
      } else if (body) {
        if (body.items) {
          m.items = body.items
            .filter((i) => i.qty > 0)
            .map((i) => {
              const old = m.items.find((x) => x.productId === i.productId);
              const p = products.find((x) => x.id === i.productId);
              return { ...(old ?? { productId: i.productId, title: p?.title ?? '?', price: p?.price ?? 0, packSize: p?.packSize ?? null }), qty: i.qty };
            });
        }
        if (body.budgetPerOrder) m.budgetPerOrder = body.budgetPerOrder;
        if (body.budgetPerMonth) m.budgetPerMonth = body.budgetPerMonth;
        if (m.nextOrder) m.nextOrder.total = orderTotal(m);
      }
      mandates = mandates.map((x) => (x.id === id ? m : x));
      return wait(m);
    },
    async demoTimeline() {
      return wait(timeline(), 120);
    },
    async demoMetrics() {
      const mcp = events.filter((e) => e.mcp);
      return wait({
        before: { steps: 5, fields: 11, source: 'Baymard Institute: средний чекаут — 5 шагов и 11 полей формы' },
        after: { taps: 1 },
        mcpCalls: mcp.length,
        payments: mcp.filter((e) => e.mcp!.tool === 'create_payment').length,
        receipts: mcp.filter((e) => e.mcp!.receiptStatus).length,
        shops: secondShopShown ? 2 : 1,
      });
    },
    async demoSimulate(input) {
      if (input.action === 'reset') resetDemo();
      else if (input.action === 'connect_second_shop') {
        if (!secondShopShown) events = [...events, ...toEvents(SECOND_SHOP, clock)];
        secondShopShown = true;
      } else if (scriptPos < SCRIPT.length) {
        const chunk = SCRIPT[scriptPos++];
        clock = DEMO_START + Math.max(...chunk.map((e) => e.dayOffset)) * DAY;
        events = [...events, ...toEvents(chunk, DEMO_START)];
      }
      return wait(timeline(), 300);
    },
    async demoDashboard(shop) {
      return self.getDashboard(shop === 'rodnik' ? 'shop_rodnik' : 'shop_hvost');
    },
    async getShopMcp(shopId) {
      return wait({ calls: dashboardFor(shopOr404(shopId), events).mcpCalls ?? [] });
    },
    async tourInvoice() {
      return wait({ invoiceId: 'inv_mock', url: 'https://yookassa.ru/', status: 'pending', amount: 450000 }, 300);
    },
    async refundOrder() {
      return wait({ ok: true }, 300);
    },
    async tourPay(orderId) {
      const order = { ...asOrder(initialMandates()[0], 'paid'), id: orderId, status: 'delivering' as const };
      return wait({ mode: 'stub' as const, paymentId: PAY_ID(9), status: 'succeeded', order }, 500);
    },
    async demoBuyers() {
      return wait([{ name: 'Анна', shop: 'Хвост и Миска', contact: 'a***@example.ru', link: '/s/hvost' }]);
    },
    async getInbox() {
      // Mirror of the bot: an offer for proposed mandates, a stock check for reminded orders.
      const list: InboxMessage[] = mandates.flatMap((m): InboxMessage[] => {
        const items = m.items.map((i) => `${i.title} × ${i.qty}`).join('\n');
        if (m.status === 'proposed')
          return [{
            id: `msg_offer_${m.id}`, at: m.createdAt, orderId: null, shopId: m.shopId,
            text: `«${m.shop.name}»: ${m.estimate.explanation}\n\nСоздать поручение? Бюджет: до ${fmtRub(m.budgetPerOrder)} за раз, ${fmtRub(m.budgetPerMonth)} в месяц.`,
            buttons: [[{ text: 'Создать поручение', data: `accept:${m.id}` }, { text: 'Не нужно', data: `decline:${m.id}` }]],
          }];
        if (m.status === 'active' && m.nextOrder?.status === 'reminded')
          return [{
            id: `msg_rem_${m.nextOrder.id}`, at: iso(Date.parse(m.nextOrder.scheduledFor) - 3 * DAY), orderId: m.nextOrder.id, shopId: m.shopId,
            text: `«${m.shop.name}»: как запасы? ${date(m.nextOrder.scheduledFor)} привезём:\n${items}\nИтого ${fmtRub(m.nextOrder.total)}. Без вашего ответа ничего не спишем.`,
            buttons: [
              [{ text: 'Подтверждаю', data: `confirm:${m.nextOrder.id}` }],
              [{ text: 'Раньше', data: `earlier:${m.nextOrder.id}` }, { text: 'Перенести', data: `postpone:${m.nextOrder.id}` }, { text: 'Пропустить', data: `skip:${m.nextOrder.id}` }],
            ],
          }];
        return [];
      });
      return wait(list);
    },
    async pressButton(data) {
      const [action, id] = data.split(':');
      if (action === 'accept' || action === 'decline') {
        await self.mandate(id, action === 'accept' ? 'accept' : 'cancel');
        return wait({ message: action === 'accept' ? 'Поручение создано. За 3 дня до даты спросим, как запасы.' : 'Хорошо, не предлагаем.' });
      }
      const res = await self.orderAction(id, action as OrderAction);
      return { message: res.message };
    },
    async reply(text) {
      const t = text.toLowerCase();
      const order = mandates.find((m) => m.nextOrder?.status === 'reminded')?.nextOrder;
      const action: OrderAction | null = /^да$|подтвер|везите/.test(t) ? 'confirm' : /раньше|законч/.test(t) ? 'earlier' : /пропус|не надо/.test(t) ? 'skip' : /перен|позже|суббот|недел/.test(t) ? 'postpone' : null;
      if (!order || !action) return wait({ message: 'Не понял ответ. Нажмите кнопку или напишите, например: «привезите раньше» или «перенесите на неделю».' });
      return { message: (await self.orderAction(order.id, action)).message };
    },
  };
  return self;
}

function fail(status: number, message: string): never {
  throw new ApiError(status, message);
}

const TR: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ы: 'y', э: 'e', ю: 'yu', я: 'ya' };
const translit = (s: string) =>
  [...s.toLowerCase()].map((c) => TR[c] ?? (/[a-z0-9]/.test(c) ? c : '')).join('');

type Row = [buyer: string, items: string, day: number, rubles: number, status: Order['status']];
/** Same story as /demo after step 3: Мария, Ирина and Анна on mandates, 15 230 ₽ in 30 days (server seed + Анна). */
function dashboardFor(shop: ShopPublic, events: DemoEvent[]): Dashboard {
  const hvost = shop.id === 'shop_hvost';
  const rows: Row[] = hvost
    ? [
        ['Мария', 'Наполнитель комкующийся, 10 л × 2', 4, 1780, 'scheduled'],
        ['Ирина', 'Корм для собак средних пород, 12 кг', 5, 6900, 'scheduled'],
        ['Мария', 'Наполнитель комкующийся, 10 л × 2', 24, 1780, 'scheduled'],
        ['Анна', 'Urinary S/O 2 кг, наполнитель 10 л × 2', 25, 4770, 'reminded'],
      ]
    : [
        ['Ольга', 'Вода питьевая, 19 л × 2', 4, 820, 'confirmed'],
        ['Ольга', 'Вода питьевая, 19 л × 2', 18, 820, 'scheduled'],
      ];
  const orders: OrderView[] = rows.map(([buyerName, itemsText, day, rubles, status], n) => ({
    id: `order_${shop.id}_${n}`,
    mandateId: `mandate_${buyerName}`,
    shopId: shop.id,
    buyerId: `buyer_${buyerName}`,
    buyerName,
    itemsText,
    items: [],
    total: rub(rubles),
    status,
    scheduledFor: iso(DEMO_START + day * DAY),
    paymentId: null,
    invoiceId: null,
    refundId: null,
    receiptStatus: null, chargeRef: null, chargeStartedAt: null, remindedAt: null, stockDeadlineAt: null,
  }));
  const forecast = Array.from({ length: 30 }, (_, d) => {
    const today = orders.filter((o) => Date.parse(o.scheduledFor) === DEMO_START + d * DAY);
    return { date: iso(DEMO_START + d * DAY), orders: today.length, revenue: today.reduce((s, o) => s + o.total, 0) };
  });
  const buyers: Dashboard['regularBuyers'] = (
    hvost
      ? [
          ['Мария', 'Наполнитель 10 л', 20, 'active', 3560],
          ['Ирина', 'Корм для собак 12 кг', 42, 'active', 6900],
          ['Анна', 'Urinary S/O 2 кг, наполнитель', 25, 'active', 4770],
          ['Михаил', 'Pro Plan Medium 3 кг', 23, 'proposed', 2550],
        ]
      : [
          ['Ольга', 'Вода 19 л × 2', 14, 'active', 1640],
          ['Сергей', 'Вода 19 л × 4', 11, 'proposed', 3280],
        ]
  ).map(([name, products, intervalDays, mandateStatus, monthly], n) => ({
    buyerId: `buyer_${n}`,
    name: name as string,
    products: products as string,
    intervalDays: intervalDays as number,
    nextOrderAt: null,
    mandateStatus: mandateStatus as Mandate['status'],
    monthlyRevenue: rub(monthly as number),
  }));
  return {
    shop,
    regularBuyers: buyers,
    upcomingOrders: orders,
    forecast,
    forecastRevenue: forecast.reduce((s, f) => s + f.revenue, 0),
    forecastDemand: hvost
      ? [
          { title: 'Наполнитель комкующийся, 10 л', qty: 60, unit: 'л', packs: 6, revenue: rub(5340) },
          { title: 'Корм для собак средних пород, 12 кг', qty: 12, unit: 'кг', packs: 1, revenue: rub(6900) },
          { title: 'Royal Canin Urinary S/O, 2 кг', qty: 2, unit: 'кг', packs: 1, revenue: rub(2990) },
        ]
      : [{ title: 'Вода питьевая, 19 л', qty: 76, unit: 'л', packs: 4, revenue: rub(1640) }],
    pendingStock: hvost ? [] : orders.filter((o) => o.status === 'confirmed'),
    lostByStockTimeout: hvost ? undefined : { orders: 1, revenue: rub(820), text: 'Один заказ отменён: наличие не подтвердили за 12 часов. С МойСкладом подтверждение автоматическое.' },
    mcpCalls: [
      { at: iso(DEMO_START), tool: 'create_payment', status: 'succeeded', amount: rub(4770), args: 'повторное списание сохранённой картой', real: true, receiptStatus: 'succeeded' },
      { at: iso(DEMO_START - DAY), tool: 'create_payment', status: 'succeeded', amount: rub(2990), args: 'покупка на витрине, способ оплаты сохранён', real: true, receiptStatus: 'succeeded' },
      { at: iso(DEMO_START - 30 * DAY), tool: 'get_payments', status: 'ok', amount: null, args: 'проверка ключа магазина', real: true, receiptStatus: null },
    ],
    events: events
      .slice(-8)
      .reverse()
      .map((e) => ({ id: e.id, at: e.at, actor: e.actor, type: e.mcp?.tool ?? 'agent', payload: { title: e.title } })),
  };
}
