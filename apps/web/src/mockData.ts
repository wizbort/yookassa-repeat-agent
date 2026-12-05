// Realistic Russian demo data for VITE_MOCK=1 and the offline /demo page.
import type { DemoEvent, MandateView, Product, ShopPublic } from './api';

export const DAY = 86_400_000;
export const DEMO_START = Date.parse('2026-12-06T09:00:00+03:00');
export const iso = (ms: number) => new Date(ms).toISOString();
export const rub = (r: number) => Math.round(r * 100);

export const SHOPS: ShopPublic[] = [
  {
    id: 'shop_hvost',
    name: 'Хвост и Миска',
    category: 'pets',
    taxSystemCode: 2,
    vatCode: 1,
    inviteCode: 'hvost',
    stockMode: 'auto',
    createdAt: iso(DEMO_START - 30 * DAY),
    inviteUrl: 'https://t.me/regulyar_bot?start=hvost',
  },
  {
    id: 'shop_rodnik',
    name: 'Родник 19',
    category: 'water',
    taxSystemCode: 2,
    vatCode: 1,
    inviteCode: 'rodnik19',
    stockMode: 'manual',
    createdAt: iso(DEMO_START - 2 * DAY),
    inviteUrl: 'https://t.me/regulyar_bot?start=rodnik19',
  },
];

type P = [sku: string, title: string, key: string, pack: Product['packSize'], priceRub: number, category: string, inStock?: boolean];
const mk = (shopId: string, rows: P[]): Product[] =>
  rows.map(([sku, title, normalizedKey, packSize, priceRub, category, inStock = true]) => ({
    id: `${shopId}_${sku}`,
    shopId,
    sku,
    title,
    normalizedKey,
    packSize,
    price: rub(priceRub),
    inStock,
    category,
  }));

export const PRODUCTS: Product[] = [
  ...mk('shop_hvost', [
    ['LT-10', 'Наполнитель комкующийся бентонитовый, 10 л', 'litter-bentonite', { value: 10, unit: 'l' }, 890, 'Наполнители'],
    ['LT-W8', 'Наполнитель древесный, 8 кг', 'litter-wood', { value: 8, unit: 'kg' }, 640, 'Наполнители'],
    ['CF-2', 'Сухой корм для кошек, индейка, 2 кг', 'cat-dry-turkey', { value: 2, unit: 'kg' }, 1950, 'Корм для кошек', false],
    ['CF-4', 'Сухой корм для кошек, индейка, 4 кг', 'cat-dry-turkey', { value: 4, unit: 'kg' }, 3690, 'Корм для кошек'],
    ['CW-85', 'Влажный корм, курица в соусе, 85 г', 'cat-wet-chicken', { value: 85, unit: 'g' }, 62, 'Корм для кошек'],
    ['VD-15', 'Ветдиета Urinary для кошек, 1,5 кг', 'cat-vet-urinary', { value: 1.5, unit: 'kg' }, 2480, 'Ветдиеты'],
    ['DF-12', 'Корм для собак средних пород, ягнёнок, 12 кг', 'dog-dry-lamb', { value: 12, unit: 'kg' }, 5890, 'Корм для собак'],
    ['DT-90', 'Лакомство для собак, говяжьи палочки, 90 г', 'dog-treat-beef', { value: 90, unit: 'g' }, 290, 'Лакомства'],
    ['PD-30', 'Пелёнки впитывающие 60×60, 30 шт', 'pads-60', { value: 30, unit: 'pcs' }, 790, 'Гигиена'],
    ['SH-1', 'Шампунь для собак гипоаллергенный, 250 мл', 'dog-shampoo', null, 450, 'Гигиена'],
    ['TS-1', 'Когтеточка-столбик, 60 см', 'scratcher', null, 1290, 'Аксессуары'],
  ]),
  ...mk('shop_rodnik', [
    ['W19', 'Вода питьевая «Родник», 19 л', 'water-19', { value: 19, unit: 'l' }, 390, 'Вода'],
    ['W5', 'Вода питьевая «Родник», 5 л × 2', 'water-5', { value: 10, unit: 'l' }, 260, 'Вода'],
    ['PM', 'Помпа механическая для бутыли', 'pump', null, 490, 'Оборудование'],
    ['CUP', 'Стаканчики бумажные, 100 шт', 'cups', { value: 100, unit: 'pcs' }, 210, 'Расходники'],
  ]),
];

export const BUYER = {
  id: 'buyer_anna',
  telegramId: null,
  name: 'Анна',
  contact: { email: 'a***@example.ru' },
  createdAt: iso(DEMO_START - 25 * DAY),
};

const item = (id: string, qty: number) => {
  const p = PRODUCTS.find((x) => x.id === id)!;
  return { productId: p.id, title: p.title, qty, price: p.price, packSize: p.packSize };
};

export function initialMandates(): MandateView[] {
  const hvostItems = [item('shop_hvost_LT-10', 2), item('shop_hvost_CF-4', 1)];
  const hvostTotal = hvostItems.reduce((s, i) => s + i.price * i.qty, 0);
  return [
    {
      id: 'mandate_hvost_anna',
      shopId: 'shop_hvost',
      buyerId: BUYER.id,
      shop: { id: 'shop_hvost', name: 'Хвост и Миска' },
      items: hvostItems,
      budgetPerOrder: rub(6000),
      budgetPerMonth: rub(10000),
      paymentMethodId: 'pm_card_4477',
      status: 'active',
      autoConfirm: false,
      nextOrderAt: iso(DEMO_START + 3 * DAY),
      createdAt: iso(DEMO_START - 4 * DAY),
      estimate: {
        intervalDays: 21,
        basedOn: 2,
        confidence: 0.72,
        explanation:
          'Вы брали наполнитель 15 ноября и 6 декабря — по 2 пакета по 10 л. Получается около 0,95 л в день: двух пакетов хватает примерно на 21 день. Корма 4 кг хватает на тот же срок. Привозим за 2 дня до того, как закончится.',
      },
      nextOrder: { id: 'order_next_anna', total: hvostTotal, status: 'reminded', scheduledFor: iso(DEMO_START + 3 * DAY) },
      monthSpent: 0,
    },
    {
      id: 'mandate_rodnik_anna',
      shopId: 'shop_rodnik',
      buyerId: BUYER.id,
      shop: { id: 'shop_rodnik', name: 'Родник 19' },
      items: [item('shop_rodnik_W19', 2)],
      budgetPerOrder: rub(1500),
      budgetPerMonth: rub(3000),
      paymentMethodId: 'pm_card_4477',
      status: 'proposed',
      autoConfirm: false,
      nextOrderAt: iso(DEMO_START + 9 * DAY),
      createdAt: iso(DEMO_START - 1 * DAY),
      estimate: {
        intervalDays: 12,
        basedOn: 2,
        confidence: 0.6,
        explanation:
          'Две бутыли по 19 л у вас уходят примерно за 12 дней (покупки 12 и 24 ноября). Предлагаем привозить 2 бутыли каждые ~12 дней, пока вода ещё есть.',
      },
      nextOrder: null,
      monthSpent: 0,
    },
  ];
}

export const BUYER_NAMES = ['Анна К.', 'Михаил С.', 'Ольга П.', 'Дмитрий Л.', 'Екатерина В.', 'Сергей Н.', 'Ирина Б.', 'Алексей Г.'];

/** Payment ids in YooKassa format; created by the seed script against the test shop. */
const pid = (n: number) => `2ec1a4b${n}-000f-5000-8000-1c6e3b0a9f2${n}`;

type Ev = Omit<DemoEvent, 'id' | 'at'> & { dayOffset: number };

export const INITIAL_EVENTS: Ev[] = [
  { dayOffset: -30, step: 1, actor: 'shop', real: true, title: 'Магазин «Хвост и Миска» подключён: токен ЮKassa проверен', mcp: { tool: 'get_payments', args: 'limit: 1 — проверка токена', status: 'ok' } },
  { dayOffset: -30, step: 1, actor: 'agent', real: true, title: 'ИИ разобрал прайс: 11 товаров, фасовка и данные для чека', detail: '2 предупреждения: у «Шампунь…» нет фасовки, «Когтеточка» — разовый товар' },
  { dayOffset: -21, step: 2, actor: 'buyer', real: true, title: 'Анна открыла ссылку-приглашение и оформила первый заказ', mcp: { tool: 'create_payment', args: '3 680,00 ₽, save_payment_method: true, чек: 2 позиции', status: 'succeeded', receiptStatus: 'succeeded', id: pid(1) } },
  { dayOffset: -1, step: 2, actor: 'buyer', real: true, title: 'Вторая покупка того же наполнителя', mcp: { tool: 'create_payment', args: '1 780,00 ₽, save_payment_method: true', status: 'succeeded', receiptStatus: 'succeeded', id: pid(2) } },
  { dayOffset: -1, step: 2, actor: 'agent', real: false, title: 'Агент предложил поручение: интервал 21 день, до 6 000 ₽ за раз, 10 000 ₽ в месяц', detail: '2 покупки × 2 пакета по 10 л → ~0,95 л/день. Расчёт — код, текст — ИИ.' },
  { dayOffset: 0, step: 2, actor: 'buyer', real: false, title: 'Анна приняла поручение одной кнопкой' },
];

/** Each "fast-forward" press plays the next chunk. */
export const SCRIPT: Ev[][] = [
  [
    { dayOffset: 18, step: 3, actor: 'agent', real: false, title: 'За 3 дня до даты: «Как запасы? Привезём 2 пакета наполнителя и корм на 5 470 ₽»', detail: 'Кнопки: Подтверждаю · Раньше · Перенести · Пропустить · Поправить корзину' },
    { dayOffset: 18, step: 3, actor: 'buyer', real: false, title: 'Анна: «Раньше» — наполнитель кончается быстрее' },
    { dayOffset: 18, step: 3, actor: 'agent', real: false, title: 'Расход пересчитан: 0,95 → 1,1 л/день, интервал 21 → 18 дней, доставка перенесена на 2 дня раньше' },
  ],
  [
    { dayOffset: 19, step: 4, actor: 'buyer', real: false, title: 'Анна: «Подтверждаю»' },
    { dayOffset: 19, step: 4, actor: 'system', real: false, title: 'Наличие подтверждено автоматически (склад магазина, заглушка МойСклад)' },
    { dayOffset: 19, step: 4, actor: 'agent', real: true, title: 'Повторное списание по сохранённой карте, без участия покупателя', mcp: { tool: 'create_payment', args: '5 470,00 ₽, payment_method_id: сохранённый, чек 54-ФЗ', status: 'succeeded', id: pid(3) } },
    { dayOffset: 19, step: 4, actor: 'agent', real: true, title: 'Чек зарегистрирован', mcp: { tool: 'get_receipts', args: `payment_id: ${pid(3).slice(0, 13)}…`, status: 'ok', receiptStatus: 'succeeded' } },
    { dayOffset: 20, step: 4, actor: 'shop', real: false, title: 'Магазин получил уведомление: собрать и доставить заказ своей доставкой' },
  ],
  [
    { dayOffset: 37, step: 5, actor: 'agent', real: true, title: 'Сумма 6 950 ₽ больше бюджета 6 000 ₽ — не списываем, отправили ссылку на оплату', mcp: { tool: 'create_invoice', args: '6 950,00 ₽, срок 3 дня', status: 'pending', id: 'inv_5f3a91c2' } },
    { dayOffset: 38, step: 5, actor: 'agent', real: false, title: 'Корма 2 кг нет → замена 4 кг за 3 690 ₽: хватит примерно на месяц, следующий заказ 12 февраля', detail: 'Замену предложил ИИ, дату пересчитал код по фасовке' },
    { dayOffset: 56, step: 5, actor: 'agent', real: true, title: 'Списание отклонено: недостаточно средств', mcp: { tool: 'create_payment', args: '5 470,00 ₽, payment_method_id: сохранённый', status: 'canceled', id: pid(4) } },
    { dayOffset: 56, step: 5, actor: 'agent', real: true, title: 'Повторная попытка после «Повторить списание» — успешно', mcp: { tool: 'create_payment', args: '5 470,00 ₽, повтор', status: 'succeeded', receiptStatus: 'pending', id: pid(5) } },
    { dayOffset: 58, step: 5, actor: 'buyer', real: false, title: 'Недовоз 1 пакета → частичный возврат; затем Анна отменила поручение одним сообщением' },
    { dayOffset: 58, step: 5, actor: 'agent', real: true, title: 'Частичный возврат с чеком; сохранённый способ оплаты больше не используется', mcp: { tool: 'create_refund', args: '890,00 ₽ из 5 470,00 ₽, чек возврата', status: 'succeeded', receiptStatus: 'pending', id: 'rf_2ec1a4b5' } },
  ],
  [
    { dayOffset: 60, step: 7, actor: 'system', real: false, title: 'Прогноз для закупки: по поручениям через 3 дня нужно 64 пакета наполнителя, на складе 50 — дозакажите' },
  ],
];

export const SECOND_SHOP: Ev[] = [
  { dayOffset: 0, step: 6, actor: 'shop', real: true, title: '«Родник 19» (вода 19 л) подключён за 30 секунд: токен + прайс из 4 строк', mcp: { tool: 'get_payments', args: 'limit: 1 — проверка токена', status: 'ok' } },
  { dayOffset: 0, step: 6, actor: 'agent', real: false, title: 'Витрина и ссылка-приглашение готовы; на сайте магазина — кнопка «Привозить регулярно»' },
];

export const PAY_ID = pid;
