// The jury stage: one scripted story in 6 scenes, on the same shops, buyers and prices as the
// server seed (apps/server/src/seed.ts), so /demo and /shop/demo tell one story.
// Each scene shows one focus widget; the stage highlights what changed since the previous scene.

export type Msg =
  | { id: string; kind: 'bot'; text: string; time: string; buttons?: string[][]; tap?: string }
  | { id: string; kind: 'me'; text: string; time: string }
  | { id: string; kind: 'day'; text: string };

export type Tone = 'ok' | 'warn' | 'violet' | 'muted';
export interface OrderRow { id: string; buyer: string; items: string; date: string; total: number; status: string; tone: Tone }
export interface Kpis { regular: number; mandates: number; revenue30: number }

export type Focus =
  | {
      kind: 'connect';
      seconds: number;
      products: number;
      history: { payments: number; buyers: number };
      rows: [raw: string, clean: string, price: string][];
      invite: string;
    }
  | { kind: 'offer'; purchases: [date: string, items: string][]; calc: [label: string, value: string][] }
  | { kind: 'interval'; from: number; to: number; dateFrom: string; dateTo: string; orders: OrderRow[] }
  | { kind: 'charge'; order: OrderRow; checks: string[] }
  | { kind: 'edge'; sub: { from: string; to: string; price: string; next: string }; invoice: { total: string; budget: string }; order: OrderRow };

export interface LogItem {
  id: string;
  who: 'mcp' | 'agent' | 'sim';
  at: string;
  title: string;
  tool?: string;
  args?: string;
  status?: { label: string; tone: Tone };
  receipt?: string;
}

export interface Scene {
  short: string;
  title: string;
  caption: string;
  shop: { key: 'hvost' | 'rodnik'; name: string; note: string };
  kpis?: Kpis;
  focus: Focus;
  chat: Msg[];
  log: LogItem[];
}

const R = (rub: number) => Math.round(rub * 100);
const HVOST = { key: 'hvost' as const, name: 'Хвост и Миска', note: 'Зоотовары · наличие подтверждает склад автоматически' };
const BASE: Kpis = { regular: 4, mandates: 2, revenue30: R(10460) };
const WITH_ANNA: Kpis = { regular: 4, mandates: 3, revenue30: R(15230) };

const ctxOrders: OrderRow[] = [
  { id: 'o-maria', buyer: 'Мария', items: 'Наполнитель 10 л × 2', date: '10 декабря', total: R(1780), status: 'Запланирован', tone: 'muted' },
  { id: 'o-irina', buyer: 'Ирина', items: 'Корм для собак 12 кг', date: '11 декабря', total: R(6900), status: 'Запланирован', tone: 'muted' },
];
const ANNA_ITEMS = 'Urinary S/O 2 кг, наполнитель 10 л × 2';

// ---------- chat ----------
const c1: Msg[] = [
  { id: 'd1', kind: 'day', text: 'Сегодня' },
  { id: 'm-invite', kind: 'bot', time: '10:02', text: '«Хвост и Миска» пригласил вас в Регуляр. Здесь витрина магазина и ваши заказы.', buttons: [['Открыть витрину']] },
];
const c2: Msg[] = [
  ...c1,
  { id: 'm-paid', kind: 'bot', time: '10:06', text: 'Оплачено 2 990 ₽ — Royal Canin Urinary S/O, 2 кг. Чек отправлен на a***@example.ru.' },
  {
    id: 'm-offer',
    kind: 'bot',
    time: '10:06',
    text: 'Urinary 2 кг у вас уходит примерно за 4 недели: 4 покупки за 3 месяца, наполнитель — 2 пакета на тот же срок.\n\nПривозить самим, пока не закончилось? Бюджет: до 6 000 ₽ за раз, 12 000 ₽ в месяц. Каждое списание — только после вашего «Подтверждаю».',
    buttons: [['Создать поручение'], ['Изменить бюджет', 'Не нужно']],
    tap: 'Создать поручение',
  },
];
const c3: Msg[] = [
  ...c2,
  { id: 'm-yes', kind: 'me', time: '10:07', text: 'Создать поручение' },
  { id: 'd2', kind: 'day', text: '28 декабря' },
  {
    id: 'm-remind',
    kind: 'bot',
    time: '09:00',
    text: 'Как запасы? 3 января привезём:\nUrinary S/O 2 кг — 2 990 ₽\nНаполнитель 10 л × 2 — 1 780 ₽\nИтого 4 770 ₽',
    buttons: [['Подтверждаю'], ['Раньше', 'Перенести', 'Пропустить']],
  },
  { id: 'm-earlier', kind: 'me', time: '09:14', text: 'Раньше' },
  {
    id: 'm-recalc',
    kind: 'bot',
    time: '09:14',
    text: 'Привезём 31 декабря. Учли, что корм уходит быстрее: теперь интервал 25 дней вместо 28. Подтверждаете 4 770 ₽?',
    buttons: [['Подтверждаю']],
    tap: 'Подтверждаю',
  },
];
const c4: Msg[] = [
  ...c3,
  { id: 'm-confirm', kind: 'me', time: '09:15', text: 'Подтверждаю' },
  { id: 'm-charged', kind: 'bot', time: '09:15', text: 'Склад подтвердил наличие. Списали 4 770 ₽ картой *4477, чек отправлен на a***@example.ru. Привезём 31 декабря.' },
];
const c5: Msg[] = [
  ...c4,
  { id: 'd3', kind: 'day', text: '22 января' },
  {
    id: 'm-sub',
    kind: 'bot',
    time: '09:00',
    text: 'Urinary 2 кг закончился у поставщика. Есть 4 кг за 5 490 ₽ — хватит примерно на 7 недель, следующий заказ 18 февраля. Заменить?',
    buttons: [['Заменить', 'Без корма']],
  },
  { id: 'm-sub-yes', kind: 'me', time: '09:21', text: 'Заменить' },
  { id: 'm-inv', kind: 'bot', time: '09:21', text: 'Сумма 7 270 ₽ больше вашего бюджета 6 000 ₽ за раз — сами не списываем. Оплатите по ссылке, если согласны.', buttons: [['Оплатить 7 270 ₽']] },
];
const c6: Msg[] = [
  ...c5,
  {
    id: 'm-rodnik',
    kind: 'bot',
    time: '12:40',
    text: '«Родник 19» тоже пригласил вас. Один бот — все ваши магазины, заказы и поручения:',
    buttons: [['Хвост и Миска · поручение'], ['Родник 19 · новый магазин']],
  },
];

// ---------- scenes ----------
export const SCENES: Scene[] = [
  {
    short: 'Магазин подключился',
    title: 'Магазин подключается за минуту',
    caption: 'Токен ЮKassa и прайс как есть. Регуляр собирает витрину и по истории платежей находит постоянных покупателей.',
    shop: { ...HVOST, note: 'Подключён сегодня · зоотовары' },
    focus: {
      kind: 'connect',
      seconds: 41,
      products: 8,
      history: { payments: 12, buyers: 4 },
      rows: [
        ['RC Urinary SO 2кг', 'Royal Canin Urinary S/O, 2 кг', '2 990 ₽'],
        ['наполнитель комк. 10л', 'Наполнитель комкующийся, 10 л', '890 ₽'],
        ['ProPlan medium 3 кг', 'Purina Pro Plan Medium Adult, 3 кг', '2 550 ₽'],
      ],
      invite: 't.me/regulyar_bot?start=hvost',
    },
    chat: c1,
    log: [
      { id: 'l1', who: 'mcp', at: '10:00', tool: 'get_payments', args: 'limit: 1', status: { label: 'ok', tone: 'ok' }, title: 'Токен магазина проверен' },
      { id: 'l2', who: 'mcp', at: '10:00', tool: 'get_payments', args: 'за 3 месяца', status: { label: '12 платежей', tone: 'ok' }, title: 'Загружена история платежей магазина' },
      { id: 'l3', who: 'mcp', at: '10:01', tool: 'get_receipts', args: '12 чеков', status: { label: 'ok', tone: 'ok' }, title: 'Позиции чеков сопоставлены с прайсом' },
      { id: 'l4', who: 'agent', at: '10:01', title: 'Прайс разобран: 8 товаров с фасовкой. Найдено 4 покупателя с регулярным спросом' },
    ],
  },
  {
    short: 'Две покупки',
    title: 'Агент предлагает поручение',
    caption: 'Анна снова купила корм. Код считает её реальный расход, ИИ объясняет расчёт и предлагает поручение с бюджетом.',
    shop: HVOST,
    kpis: BASE,
    focus: {
      kind: 'offer',
      purchases: [
        ['6 сентября', 'Urinary 2 кг, наполнитель'],
        ['5 октября', 'Urinary 2 кг, наполнитель'],
        ['2 ноября', 'Urinary 2 кг × 2'],
        ['6 декабря', 'Urinary 2 кг'],
      ],
      calc: [
        ['Расход корма', '~2 кг за 4 недели'],
        ['Интервал', '28 дней'],
        ['Сумма заказа', '4 770 ₽'],
        ['Бюджет', 'до 6 000 ₽ за раз'],
      ],
    },
    chat: c2,
    log: [
      { id: 'l5', who: 'mcp', at: '10:05', tool: 'create_payment', args: '2 990,00 ₽ · save_payment_method', status: { label: 'succeeded', tone: 'ok' }, receipt: 'чек succeeded', title: 'Покупка на витрине, способ оплаты сохранён' },
      { id: 'l6', who: 'agent', at: '10:06', title: '4 покупки за 3 месяца → корм уходит за ~4 недели. Предложить поручение: до 6 000 ₽ за раз, 12 000 ₽ в месяц' },
    ],
  },
  {
    short: 'Напоминание',
    title: 'За 3 дня: «Как запасы?» → «Раньше»',
    caption: 'Бот присылает состав и сумму. Анна отвечает «Раньше» — агент ускоряет расход и пересчитывает интервал.',
    shop: HVOST,
    kpis: WITH_ANNA,
    focus: {
      kind: 'interval',
      from: 28,
      to: 25,
      dateFrom: '3 января',
      dateTo: '31 декабря',
      orders: [{ id: 'o-anna', buyer: 'Анна', items: ANNA_ITEMS, date: '31 декабря', total: R(4770), status: 'Ждём ответа', tone: 'warn' }, ctxOrders[0]],
    },
    chat: c3,
    log: [
      { id: 'l7', who: 'sim', at: '28 дек', title: 'Время демо: +3 недели' },
      { id: 'l8', who: 'agent', at: '09:00', title: 'Напоминание за 3 дня: 4 770 ₽, кнопки ответа' },
      { id: 'l9', who: 'agent', at: '09:14', title: '«Раньше» → интервал 28 → 25 дней, доставка 3 января → 31 декабря' },
    ],
  },
  {
    short: 'Подтверждаю',
    title: '«Подтверждаю» → склад → списание → чек',
    caption: 'Одно касание: склад подтверждает наличие, деньги списываются сохранённым способом в пределах бюджета, чек уходит покупателю.',
    shop: HVOST,
    focus: {
      kind: 'charge',
      order: { id: 'o-anna', buyer: 'Анна', items: ANNA_ITEMS, date: '31 декабря', total: R(4770), status: 'Оплачен · чек', tone: 'ok' },
      checks: ['Склад подтвердил наличие автоматически', '4 770 ₽ ≤ 6 000 ₽ за раз и ≤ 12 000 ₽ в месяц', 'Списано картой *4477 без участия покупателя', 'Чек 54-ФЗ зарегистрирован'],
    },
    chat: c4,
    log: [
      { id: 'l10', who: 'sim', at: '09:15', title: 'Склад подтвердил наличие (МойСклад, заглушка)' },
      { id: 'l11', who: 'agent', at: '09:15', title: 'Бюджет соблюдён → списать сохранённым способом' },
      { id: 'l12', who: 'mcp', at: '09:15', tool: 'create_payment', args: '4 770,00 ₽ · payment_method_id', status: { label: 'succeeded', tone: 'ok' }, title: 'Повторное списание без участия покупателя' },
      { id: 'l13', who: 'mcp', at: '09:16', tool: 'get_receipts', args: 'payment_id 32a67b65…', status: { label: 'ok', tone: 'ok' }, receipt: 'чек succeeded', title: 'Чек 54-ФЗ зарегистрирован' },
    ],
  },
  {
    short: 'Сложный случай',
    title: 'Нет товара → замена; сверх бюджета → ссылка',
    caption: 'Корма 2 кг нет — агент предлагает 4 кг и пересчитывает дату. Сумма выше бюджета — не списываем, а отправляем ссылку на оплату.',
    shop: HVOST,
    focus: {
      kind: 'edge',
      sub: { from: 'Urinary S/O 2 кг', to: 'Urinary S/O 4 кг', price: '5 490 ₽', next: '18 февраля' },
      invoice: { total: '7 270 ₽', budget: '6 000 ₽' },
      order: { id: 'o-anna', buyer: 'Анна', items: 'Urinary S/O 4 кг, наполнитель 10 л × 2', date: '25 января', total: R(7270), status: 'Ссылка на оплату', tone: 'violet' },
    },
    chat: c5,
    log: [
      { id: 'l14', who: 'agent', at: '09:00', title: '2 кг нет → замена 4 кг; по фасовке следующий заказ 18 февраля' },
      { id: 'l15', who: 'agent', at: '09:21', title: '7 270 ₽ > 6 000 ₽ за раз → не списывать, выставить счёт' },
      { id: 'l16', who: 'mcp', at: '09:21', tool: 'create_invoice', args: '7 270,00 ₽ · срок 3 дня', status: { label: 'pending', tone: 'warn' }, title: 'Ссылка на оплату сверх бюджета' },
    ],
  },
  {
    short: 'Второй магазин',
    title: '«Родник 19» подключён за 27 секунд',
    caption: 'Другая ниша — вода 19 л. Тот же продукт без разработки: токен, прайс, ссылка. Покупатель видит оба магазина в одном боте.',
    shop: { key: 'rodnik', name: 'Родник 19', note: 'Подключён только что · вода 19 л' },
    focus: {
      kind: 'connect',
      seconds: 27,
      products: 4,
      history: { payments: 8, buyers: 2 },
      rows: [
        ['Вода 19л', 'Вода питьевая, 19 л', '410 ₽'],
        ['вода 5 л', 'Вода питьевая, 5 л', '190 ₽'],
        ['Стаканчики 100шт', 'Стаканчики, 100 шт', '150 ₽'],
      ],
      invite: 't.me/regulyar_bot?start=rodnik',
    },
    chat: c6,
    log: [
      { id: 'l17', who: 'mcp', at: '12:39', tool: 'get_payments', args: 'limit: 1', status: { label: 'ok', tone: 'ok' }, title: 'Токен «Родник 19» проверен' },
      { id: 'l18', who: 'mcp', at: '12:39', tool: 'get_payments', args: 'за 3 месяца', status: { label: '8 платежей', tone: 'ok' }, title: 'История: 2 покупателя с регулярным спросом' },
      { id: 'l19', who: 'agent', at: '12:40', title: 'Прайс разобран: 4 товара. Подключение заняло 27 секунд' },
    ],
  },
];
