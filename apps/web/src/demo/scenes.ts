// The jury stage: 4 steps. The phone tells the story; the card on the right shows one result.
// Shops, buyers and prices follow the server seed (apps/server/src/seed.ts) and /shop/demo.

export type Msg =
  | { id: string; kind: 'bot'; text: string; time: string; buttons?: string[][]; tap?: string }
  | { id: string; kind: 'me'; text: string; time: string }
  | { id: string; kind: 'day'; text: string };

export interface Call {
  tool: string;
  args: string;
  status: string;
  what: string;
}

export interface Scene {
  short: string;
  /** Card headline, ≤ 6 words. */
  title: string;
  /** The one big fact. */
  big: string;
  /** One line under it. */
  line: string;
  /** Optional second line (invite link, second shop). */
  extra?: string;
  calls: Call[];
  chat: Msg[];
}

const c1: Msg[] = [
  { id: 'd1', kind: 'day', text: 'Сегодня' },
  { id: 'm-invite', kind: 'bot', time: '10:02', text: '«Хвост и Миска» пригласил вас в Регуляр. Здесь витрина магазина и ваши заказы.', buttons: [['Открыть витрину']], tap: 'Открыть витрину' },
];
const c2: Msg[] = [
  ...c1,
  { id: 'm-open', kind: 'me', time: '10:03', text: 'Открыть витрину' },
  { id: 'm-paid', kind: 'bot', time: '10:06', text: 'Оплачено 2 990 ₽ — Royal Canin Urinary S/O, 2 кг. Чек отправлен.' },
  {
    id: 'm-offer',
    kind: 'bot',
    time: '10:06',
    text: 'Корм у вас уходит примерно за 4 недели. Привозить самим, пока не закончился?\n\nБюджет: до 6 000 ₽ за раз. Без вашего «Подтверждаю» ничего не спишем.',
    buttons: [['Создать поручение'], ['Изменить бюджет', 'Не нужно']],
    tap: 'Создать поручение',
  },
];
const c3: Msg[] = [
  ...c2,
  { id: 'm-yes', kind: 'me', time: '10:07', text: 'Создать поручение' },
  { id: 'd2', kind: 'day', text: '31 декабря' },
  { id: 'm-remind', kind: 'bot', time: '09:00', text: 'Как запасы? 3 января привезём корм и наполнитель на 4 770 ₽.', buttons: [['Подтверждаю'], ['Раньше', 'Перенести', 'Пропустить']] },
  { id: 'm-confirm', kind: 'me', time: '09:12', text: 'Подтверждаю' },
  { id: 'm-charged', kind: 'bot', time: '09:12', text: 'Списали 4 770 ₽ сохранённой картой, чек отправлен. Привезём 3 января.' },
];
const c4: Msg[] = [
  ...c3,
  { id: 'm-rodnik', kind: 'bot', time: '12:40', text: '«Родник 19» тоже пригласил вас. Один бот — все ваши магазины:', buttons: [['Хвост и Миска · поручение'], ['Родник 19 · новый магазин']] },
];

export const SCENES: Scene[] = [
  {
    short: 'Магазин подключился',
    title: 'Магазин подключился за 41 с',
    big: '4 постоянных покупателя',
    line: 'найдены в истории платежей ЮKassa',
    extra: 't.me/regulyar_bot?start=hvost',
    calls: [
      { tool: 'get_payments', args: 'limit: 1', status: 'ok', what: 'Токен магазина проверен' },
      { tool: 'get_payments', args: 'за 3 месяца', status: '12 платежей', what: 'Загружена история платежей' },
      { tool: 'get_receipts', args: '12 чеков', status: 'ok', what: 'Чеки сопоставлены с прайсом' },
    ],
    chat: c1,
  },
  {
    short: 'Агент предлагает',
    title: 'Агент предлагает поручение',
    big: 'Корм уходит за\u00a0~4\u00a0недели',
    line: 'Интервал и сумму считает код, ИИ объясняет',
    calls: [{ tool: 'create_payment', args: '2 990,00 ₽ · save_payment_method', status: 'succeeded', what: 'Покупка, способ оплаты сохранён' }],
    chat: c2,
  },
  {
    short: 'Одно «да»',
    title: 'Одно «да» → списание и чек',
    big: 'Списано 4 770 ₽',
    line: 'без участия покупателя',
    extra: 'Было 5 шагов и 11 полей → стало 1 касание',
    calls: [
      { tool: 'create_payment', args: '4 770,00 ₽ · payment_method_id', status: 'succeeded', what: 'Повторное списание сохранённым способом' },
      { tool: 'get_receipts', args: 'payment_id', status: 'чек', what: 'Чек 54-ФЗ зарегистрирован' },
    ],
    chat: c3,
  },
  {
    short: 'Выручка магазина',
    title: 'Магазин видит будущую выручку',
    big: '15 230 ₽',
    line: '3 поручения на 30 дней вперёд',
    extra: 'Второй магазин подключён за 27 с',
    calls: [{ tool: 'get_payments', args: 'limit: 1', status: 'ok', what: 'Токен «Родник 19» проверен' }],
    chat: c4,
  },
];
