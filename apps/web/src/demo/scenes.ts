// The jury stage: one scripted story in 6 scenes. Each scene is the full state of the three panes,
// so «Назад» and deep links work; the stage highlights whatever differs from the previous scene.

export type ChatItem =
  | { id: string; kind: 'bot'; text: string; buttons?: string[][]; pressed?: string }
  | { id: string; kind: 'me'; text: string }
  | { id: string; kind: 'note'; text: string };

export type Status = { label: string; kind: 'ok' | 'warn' | 'violet' | 'muted' };
export interface OrderRow { id: string; buyer: string; items: string; date: string; total: number; status: Status }
export interface DemandRow { title: string; need: string; stock: string; short?: string }

export interface ShopPane {
  shop: 'hvost' | 'rodnik';
  name: string;
  note: string;
  /** Revenue KPI is the forecast sum, so the two never disagree. */
  kpi: { mandates: number; waiting: number };
  /** Revenue per day for the next 30 days, kopecks. */
  forecast: number[];
  orders: OrderRow[];
  demand: DemandRow[];
  /** Scenes 1 and 6: the shop just connected. */
  connect?: { seconds: number; products: number; warnings: string[]; sample: [string, string, string][]; invite: string };
  stock?: { text: string; state: 'ok' | 'wait' };
}

export interface LogItem {
  id: string;
  who: 'mcp' | 'agent' | 'sim';
  title: string;
  tool?: string;
  args?: string;
  status?: Status;
  receipt?: Status;
}

export interface Scene {
  short: string;
  title: string;
  caption: string;
  /** Button in the chat that the buyer presses to get to the next scene. */
  press?: string;
  chat: ChatItem[];
  shop: ShopPane;
  log: LogItem[];
}

const R = (rub: number) => Math.round(rub * 100);
const ok = (label: string): Status => ({ label, kind: 'ok' });
const warn = (label: string): Status => ({ label, kind: 'warn' });

function forecast(seed: number, extra: Record<number, number> = {}): number[] {
  return Array.from({ length: 30 }, (_, d) => {
    const base = [0, 2, 1, 3, 0, 2, 4][(d + seed) % 7] * 1890 + (d % 5 === 2 ? 3690 : 0);
    return R(base + (extra[d] ?? 0));
  });
}

const HVOST = 'Хвост и Миска';
const ANNA_ITEMS = 'Наполнитель 10 л × 2, корм 4 кг';

const otherOrders: OrderRow[] = [
  { id: 'o-mikh', buyer: 'Михаил', items: 'Pro Plan 3 кг', date: '8 дек', total: R(2550), status: { label: 'Ждём ответа', kind: 'warn' } },
  { id: 'o-olga', buyer: 'Ольга', items: 'Ветдиета Urinary 1,5 кг', date: '11 дек', total: R(2480), status: { label: 'Запланирован', kind: 'muted' } },
];

const demand: DemandRow[] = [
  { title: 'Наполнитель комкующийся, 10 л', need: '64 уп.', stock: '50', short: 'дозаказать 14' },
  { title: 'Корм для кошек, индейка, 4 кг', need: '22 уп.', stock: '40' },
  { title: 'Влажный корм, 85 г', need: '140 шт', stock: '300' },
];

const connected: ShopPane = {
  shop: 'hvost',
  name: HVOST,
  note: 'Подключён сегодня · наличие подтверждает склад автоматически',
  kpi: { mandates: 0, waiting: 0 },
  forecast: Array(30).fill(0),
  orders: [],
  demand: [],
  connect: {
    seconds: 41,
    products: 11,
    warnings: ['«Когтеточка» — разовый товар, поручение не предлагаем', 'Строка 9: дубликат наполнителя объединён'],
    sample: [
      ['наполнитель комк. 10л', 'Наполнитель комкующийся, 10 л', '890 ₽'],
      ['Корм сух. д/кошек индейка 4кг', 'Корм для кошек, индейка, 4 кг', '3 690 ₽'],
      ['пелёнки 60х60 30шт', 'Пелёнки 60×60, 30 шт', '790 ₽'],
    ],
    invite: 't.me/regulyar_bot?start=hvost',
  },
};

const live = (patch: Partial<ShopPane>): ShopPane => ({
  shop: 'hvost',
  name: HVOST,
  note: 'Наличие подтверждает склад автоматически (МойСклад)',
  kpi: { mandates: 6, waiting: 0 },
  forecast: forecast(1),
  orders: otherOrders,
  demand,
  ...patch,
});

const chat1: ChatItem[] = [
  { id: 'c-invite', kind: 'bot', text: '«Хвост и Миска» пригласил вас в Регуляр. Здесь витрина магазина и ваши заказы.', buttons: [['Открыть витрину']] },
];
const chat2: ChatItem[] = [
  ...chat1,
  { id: 'c-pay1', kind: 'note', text: '15 ноября · оплачено 1 780 ₽ · чек отправлен' },
  { id: 'c-pay2', kind: 'note', text: '6 декабря · оплачено 1 780 ₽ · чек отправлен' },
  {
    id: 'c-offer',
    kind: 'bot',
    text: 'Наполнитель 10 л вы берёте по 2 пакета примерно раз в 3 недели. Привозить сам, пока не закончился?\n\nБюджет: до 6 000 ₽ за раз, 10 000 ₽ в месяц. Каждое списание — только после вашего «Подтверждаю».',
    buttons: [['Создать поручение'], ['Изменить бюджет', 'Не нужно']],
    pressed: 'Создать поручение',
  },
];
const reminder = (date: string, pressed?: string): ChatItem => ({
  id: 'c-remind',
  kind: 'bot',
  text: `Как запасы? ${date} привезём:\nНаполнитель 10 л × 2 — 1 780 ₽\nКорм для кошек 4 кг — 3 690 ₽\nИтого 5 470 ₽`,
  buttons: [['Подтверждаю'], ['Раньше', 'Перенести', 'Пропустить'], ['Поправить корзину']],
  pressed,
});
const chat3: ChatItem[] = [
  ...chat2,
  { id: 'c-ok', kind: 'me', text: 'Создать поручение' },
  reminder('9 декабря', 'Раньше'),
  { id: 'c-earlier', kind: 'me', text: 'Раньше' },
  { id: 'c-recalc', kind: 'bot', text: 'Привезём 7 декабря. Учли, что наполнитель уходит быстрее: теперь интервал 18 дней вместо 21.', buttons: [['Подтверждаю']], pressed: 'Подтверждаю' },
];
const chat4: ChatItem[] = [
  ...chat3,
  { id: 'c-confirm', kind: 'me', text: 'Подтверждаю' },
  { id: 'c-paid', kind: 'bot', text: 'Склад подтвердил наличие. Списали 5 470 ₽ картой •• 4477, чек отправлен на a***@example.ru. Привезём 7 декабря.' },
];
const chat5: ChatItem[] = [
  ...chat4,
  { id: 'c-sub', kind: 'bot', text: 'К следующему заказу: корма 2 кг нет. Есть 4 кг за 3 690 ₽ — хватит примерно на месяц, следующий заказ 12 января. Заменить?', buttons: [['Заменить', 'Без корма']], pressed: 'Заменить' },
  { id: 'c-subok', kind: 'me', text: 'Заменить' },
  { id: 'c-inv', kind: 'bot', text: 'Сумма 6 950 ₽ больше бюджета 6 000 ₽ за раз — сами не списываем. Оплатите по ссылке, если согласны:', buttons: [['Оплатить 6 950 ₽']] },
];
const chat6: ChatItem[] = [
  ...chat5,
  { id: 'c-rodnik', kind: 'bot', text: '«Родник 19» тоже пригласил вас. Теперь в Регуляре два ваших магазина — заказы и поручения в одном месте.', buttons: [['Открыть «Родник 19»']] },
];

const annaRow = (date: string, status: Status, total = R(5470), items = ANNA_ITEMS): OrderRow => ({ id: 'o-anna', buyer: 'Анна', items, date, total, status });

export const SCENES: Scene[] = [
  {
    short: 'Магазин подключился',
    title: 'Магазин подключается за минуту',
    caption: 'Магазин вводит токен ЮKassa и загружает прайс как есть. ИИ собирает витрину, Регуляр выдаёт ссылку-приглашение.',
    chat: chat1,
    shop: connected,
    log: [
      { id: 'l1', who: 'mcp', title: 'Токен магазина проверен', tool: 'get_payments', args: 'limit: 1', status: ok('ok') },
      { id: 'l2', who: 'agent', title: 'ИИ разобрал прайс: 11 товаров, фасовка и данные для чека, 2 предупреждения' },
    ],
  },
  {
    short: 'Две покупки',
    title: 'После второй покупки агент предлагает поручение',
    caption: 'Анна дважды купила наполнитель. Код считает реальный расход, ИИ объясняет расчёт и предлагает поручение с бюджетом.',
    press: 'Создать поручение',
    chat: chat2,
    shop: live({ kpi: { mandates: 6, waiting: 0 } }),
    log: [
      { id: 'l3', who: 'mcp', title: 'Первая покупка, способ оплаты сохранён', tool: 'create_payment', args: '1 780,00 ₽ · save_payment_method · чек 54-ФЗ', status: ok('succeeded'), receipt: ok('чек: succeeded') },
      { id: 'l4', who: 'mcp', title: 'Вторая покупка того же товара', tool: 'create_payment', args: '1 780,00 ₽ · чек 54-ФЗ', status: ok('succeeded'), receipt: ok('чек: succeeded') },
      { id: 'l5', who: 'mcp', title: 'Позиции чеков для расчёта расхода', tool: 'get_receipts', args: 'payment_id: 2 платежа', status: ok('ok') },
      { id: 'l6', who: 'agent', title: '2 × 2 пакета по 10 л за 21 день → 0,95 л в день. Предложить поручение: до 6 000 ₽ за раз, 10 000 ₽ в месяц' },
    ],
  },
  {
    short: 'Напоминание',
    title: 'За 3 дня: «Как запасы?» → «Раньше»',
    caption: 'За 3 дня до даты бот присылает состав и сумму. Анна жмёт «Раньше» — агент пересчитывает расход и интервал.',
    press: 'Подтверждаю',
    chat: chat3,
    shop: live({
      kpi: { mandates: 7, waiting: 0 },
      forecast: forecast(1, { 1: 5470 }),
      orders: [annaRow('7 дек', { label: 'Ждём ответа', kind: 'warn' }), ...otherOrders],
    }),
    log: [
      { id: 'l7', who: 'sim', title: 'Время демо: +18 дней' },
      { id: 'l8', who: 'agent', title: 'Напоминание за 3 дня: 5 470 ₽, 5 кнопок' },
      { id: 'l9', who: 'agent', title: '«Раньше» → расход 0,95 → 1,1 л в день, интервал 21 → 18 дней, доставка 9 → 7 декабря' },
    ],
  },
  {
    short: 'Подтверждаю',
    title: '«Подтверждаю» → склад → списание → чек',
    caption: 'Одно «Подтверждаю»: склад подтверждает наличие, деньги списываются сохранённым способом в пределах бюджета, чек уходит покупателю.',
    chat: chat4,
    shop: live({
      kpi: { mandates: 7, waiting: 0 },
      forecast: forecast(1, { 1: 5470 }),
      orders: [annaRow('7 дек', { label: 'Оплачен · чек', kind: 'ok' }), ...otherOrders],
      stock: { text: 'Наличие для заказа Анны подтверждено складом автоматически', state: 'ok' },
    }),
    log: [
      { id: 'l10', who: 'sim', title: 'Склад подтвердил наличие (МойСклад, заглушка)' },
      { id: 'l11', who: 'agent', title: 'Бюджет: 5 470 ₽ ≤ 6 000 ₽ за раз и ≤ 10 000 ₽ в месяц → списать сохранённым способом' },
      { id: 'l12', who: 'mcp', title: 'Повторное списание без участия покупателя', tool: 'create_payment', args: '5 470,00 ₽ · payment_method_id: сохранённый', status: ok('succeeded') },
      { id: 'l13', who: 'mcp', title: 'Чек 54-ФЗ зарегистрирован', tool: 'get_receipts', args: 'payment_id: 32a67b65…', status: ok('ok'), receipt: ok('чек: succeeded') },
    ],
  },
  {
    short: 'Сложный случай',
    title: 'Нет товара → замена; сверх бюджета → ссылка',
    caption: 'Корма 2 кг нет — агент предлагает 4 кг и пересчитывает дату. Сумма выше бюджета — не списываем, а отправляем ссылку на оплату.',
    chat: chat5,
    shop: live({
      kpi: { mandates: 7, waiting: 0 },
      forecast: forecast(1, { 1: 5470, 26: 6950 }),
      orders: [annaRow('12 янв', { label: 'Ссылка на оплату', kind: 'violet' }, R(6950), 'Наполнитель 10 л × 2, корм 4 кг (замена 2 кг)'), ...otherOrders],
    }),
    log: [
      { id: 'l14', who: 'agent', title: 'Корма 2 кг нет → замена 4 кг; по фасовке следующий заказ 12 января' },
      { id: 'l15', who: 'agent', title: '6 950 ₽ > 6 000 ₽ за раз → не списывать, выставить счёт' },
      { id: 'l16', who: 'mcp', title: 'Ссылка на оплату сверх бюджета', tool: 'create_invoice', args: '6 950,00 ₽ · срок 3 дня', status: warn('pending') },
    ],
  },
  {
    short: 'Второй магазин',
    title: '«Родник 19» подключён за 27 секунд',
    caption: 'Другая ниша — вода 19 л. Тот же продукт без разработки: токен, прайс из 4 строк, ссылка. Покупатель видит оба магазина в одном боте.',
    chat: chat6,
    shop: {
      shop: 'rodnik',
      name: 'Родник 19',
      note: 'Подключён только что · наличие подтверждает магазин вручную',
      kpi: { mandates: 0, waiting: 0 },
      forecast: Array(30).fill(0),
      orders: [],
      demand: [],
      connect: {
        seconds: 27,
        products: 4,
        warnings: ['«Помпа механическая» — разовый товар, поручение не предлагаем'],
        sample: [
          ['Вода питьевая 19 л', 'Вода питьевая, 19 л', '390 ₽'],
          ['Вода 5 л x2', 'Вода питьевая, 5 л × 2', '260 ₽'],
          ['Стаканчики 100 шт', 'Стаканчики бумажные, 100 шт', '210 ₽'],
        ],
        invite: 't.me/regulyar_bot?start=rodnik19',
      },
    },
    log: [
      { id: 'l17', who: 'mcp', title: 'Токен «Родник 19» проверен', tool: 'get_payments', args: 'limit: 1', status: ok('ok') },
      { id: 'l18', who: 'agent', title: 'ИИ разобрал прайс: 4 товара, 1 предупреждение' },
      { id: 'l19', who: 'sim', title: 'Подключение заняло 27 секунд' },
    ],
  },
];
