// Deterministic parser of free-text Russian replies to a reminder.
import { lower, stem, titleTokens } from './text.js';

export type ReplyIntent = 'confirm' | 'earlier' | 'postpone' | 'skip' | 'edit_cart' | 'cancel_mandate' | 'refund' | 'other';

export interface ReplyArgs {
  /** Shift in days from the current next date (always positive; direction is the intent). */
  days?: number;
  /** Target delivery date, YYYY-MM-DD. */
  date?: string;
  /** Items to drop: entries of context.items when matched, otherwise the buyer's words. */
  removeItems?: string[];
  addItems?: string[];
  /** qty — new amount; delta — «ещё одну». */
  qtyChanges?: { item: string; qty?: number; delta?: number }[];
}

export interface ParsedReply {
  intent: ReplyIntent;
  args: ReplyArgs;
}

export interface ReplyContext {
  items: string[];
  /** Currently scheduled delivery, ISO date or datetime. */
  nextDate: string;
  /** Defaults to the current date; set it for reproducible results. */
  today?: string;
}

const DAY = 86_400_000;
const toDate = (iso: string) => new Date(iso.slice(0, 10) + 'T00:00:00Z');
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (isoDate: string, n: number) => iso(new Date(toDate(isoDate).getTime() + n * DAY));
const diffDays = (a: string, b: string) => Math.round((toDate(a).getTime() - toDate(b).getTime()) / DAY);
export const localToday = () => {
  const d = new Date();
  return iso(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())));
};

const NUM: Record<string, number> = {
  один: 1, одна: 1, одну: 1, одного: 1, день: 1, два: 2, две: 2, пару: 2, пара: 2, три: 3, четыре: 4,
  пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10,
};
const NUM_RE = '(\\d+|один|одна|одну|одного|два|две|пару|пара|три|четыре|пять|шесть|семь|восемь|девять|десять)';
const num = (w: string | undefined, dflt = 1) => (w ? (/^\d/.test(w) ? Number(w) : NUM[w] ?? dflt) : dflt);
const unitDays = (u: string) => (/^нед/.test(u) ? 7 : /^мес/.test(u) ? 30 : 1);

const WEEKDAYS: [RegExp, number][] = [
  [/понедельн/, 1], [/вторник/, 2], [/(?<![а-я])сред[аеуы](?![а-я])/, 3], [/четверг/, 4], [/пятниц/, 5], [/суббот/, 6], [/воскресен/, 0],
];
const MONTHS = ['январ', 'феврал', 'март', 'апрел', 'ма[йя]', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];

/** Absolute date the buyer named, if any. */
function findDate(t: string, today: string): string | undefined {
  if (/послезавтра/.test(t)) return addDays(today, 2);
  if (/завтра/.test(t)) return addDays(today, 1);
  if (/сегодня|сейчас же|прямо сейчас/.test(t)) return today;
  const after = t.match(new RegExp(`через\\s+(?:${NUM_RE}\\s+)?(дн\\S*|день|недел\\S*|месяц\\S*)`));
  if (after) return addDays(today, num(after[1]) * unitDays(after[2]));
  const dm = t.match(/\b(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?\b/);
  const dmy = dm ? { d: +dm[1], m: +dm[2] - 1, y: dm[3] } : undefined;
  const named = t.match(new RegExp(`\\b(\\d{1,2})(?:-?го)?\\s+(${MONTHS.join('|')})\\S*`));
  const parts = dmy ?? (named ? { d: +named[1], m: MONTHS.findIndex((m) => new RegExp(`^${m}`).test(named[2])), y: undefined } : undefined);
  if (parts && parts.m >= 0 && parts.m < 12 && parts.d >= 1 && parts.d <= 31) {
    let year = parts.y ? +(parts.y.length === 2 ? '20' + parts.y : parts.y) : +today.slice(0, 4);
    let d = iso(new Date(Date.UTC(year, parts.m, parts.d)));
    if (!parts.y && d < today) d = iso(new Date(Date.UTC(++year, parts.m, parts.d)));
    return d;
  }
  const nth = t.match(/(?<!\d)(\d{1,2})(?:-?го)?\s+числ/);
  if (nth && +nth[1] >= 1 && +nth[1] <= 31) {
    const [y, m] = today.split('-').map(Number);
    const d = iso(new Date(Date.UTC(y, m - 1, +nth[1])));
    return d < today ? iso(new Date(Date.UTC(y, m, +nth[1]))) : d;
  }
  const nextWeekday = (wd: number) => addDays(today, ((wd - toDate(today).getUTCDay() + 7) % 7) || 7);
  if (/после\s+выходн|следующ\S*\s+недел/.test(t)) return nextWeekday(1);
  if (/выходн/.test(t)) return nextWeekday(6);
  for (const [re, wd] of WEEKDAYS) if (re.test(t)) return nextWeekday(wd);
  return undefined;
}

/** Relative shift: «на 3 дня позже», «перенеси на неделю», «на пару дней раньше». */
function findShift(t: string): number | undefined {
  const m = t.match(new RegExp(`(?:на|подожд\\S*|отлож\\S*)\\s+(?:${NUM_RE}\\s+)?(дн\\S*|день|денек|недел\\S*|месяц\\S*)`));
  return m ? num(m[1]) * unitDays(m[2]) : undefined;
}

const CANCEL = /больше\s+не\s+(надо|нужно|присыл|привоз|вози|пиш|хочу)|не\s+(привоз|присыл|вез|пиш)\S*\s+больше|^(стоп|stop)$|отмен\S*\s+(\S+\s+)?(поручени|подписк|вс[её](?![а-я])|автозаказ|регулярн)|отпиш|отключ|не\s+хочу\s+больше|(?<!ещ[её]\s)хватит(?!\s+(на|до))|откаж|отказ\S*сь|удал\S*\s+(\S+\s+)?поручени|прекрат|unsubscribe/;
const REFUND = /верн\S*\s+(\S+\s+)?(деньг|средств|оплат)|возврат|не\s+(при|до)вез\S*|недовез|недолож|не\s+положил|не\s+(то|тот|та)(?![а-я])|брак|порван|просроч|разбит|испорч|дважды|два\s+раза\s+списал|лишн\S*\s+списал|списали\s+лишн/;
const SKIP_STRONG = /^отмена$|пропуст|пропуск|в\s+этот\s+раз\s+не|отмен\S*\s+(этот\s+|эту\s+)?(заказ|доставк|поставк)|не\s+в\s+этот\s+раз/;
const SKIP_WEAK = /^нет(?![а-я])|не\s+(надо|нужно|сейчас|вези|привоз|присыл)|пока\s+не|в\s+следующий\s+раз/;
const EARLIER = /раньше|пораньше|срочно|побыстрее|быстрее|скорее|законч|кончил|кончает|на\s+исходе|не\s+осталось|почти\s+нет|уже\s+нет|вышел|вышла|вышло/;
const POSTPONE = /перенес|перенос|позже|попозже|отлож|подожд|не\s+торопит|ещ[её]\s+(есть|осталось|много|полно|хватает|хватит)|пока\s+хватает|рановато|рано/;
const AWAY = /в\s+отъезде|уезжа|уеду|не\s+будет\s+дома|меня\s+не\s+будет|не\s+смогу\s+(принять|встретить|забрать)|не\s+дома/;
const NOT_MOVE = /не\s+(надо|нужно)\s+(перенос|переноси|менять|ничего\s+менять)/;
const CONFIRM = /(^|[^а-яa-z])(да|ага|угу|ок|окей|ok|okay|хорошо|давай\S*|подтвержд\S*|согласн?\S*|конечно|везите|привозите|жду|отлично|супер|годится|пойд[её]т|ид[её]т|можно|принято|норм\S*)($|[^а-яa-z])|^\s*\+\s*$|👍|✅/;
const EDIT_HINT = /замен|поменя|корзин|состав|убер|добав|исключ/;

const UNIT_WORDS = '(?:шт\\S*|штук\\S*|пачк\\S*|упаков\\S*|мешк\\S*|мешок|бутыл\\S*|банк\\S*|пакет\\S*|кор\\S*к\\S*)';

/** Context item the phrase mentions: Russian stem or brand-skeleton overlap. */
function findItem(phrase: string, items: string[]): string | undefined {
  const words = lower(phrase).split(/[^a-zа-я0-9]+/).filter((w) => w.length >= 3);
  const stems = new Set(words.map(stem));
  const skel = new Set(titleTokens(phrase).filter((s) => s.length >= 3 && !/^\d/.test(s)));
  return items.find((item) => {
    const iw = lower(item).split(/[^a-zа-я0-9]+/).filter((w) => w.length >= 3 && !/^(для|без)$/.test(w));
    return iw.some((w) => stems.has(stem(w))) || titleTokens(item).some((s) => skel.has(s));
  });
}

const clauseEnd = '(?=,|\\.|;|!|\\?|\\s+и\\s|\\s+а\\s|\\s+но\\s|\\s+только\\s|$)';

function cartEdits(t: string, items: string[]): Pick<ReplyArgs, 'removeItems' | 'addItems' | 'qtyChanges'> {
  const removeItems: string[] = [];
  const addItems: string[] = [];
  const qtyChanges: NonNullable<ReplyArgs['qtyChanges']> = [];
  const removeRe = new RegExp(`(?:без|убер\\S*|удал\\S*|исключ\\S*|минус|больше\\s+не\\s+\\S+|не\\s+(?:надо|нужно|клад\\S*|кладите|вез\\S*|привоз\\S*))\\s+(.+?)${clauseEnd}`, 'g');
  for (const m of t.matchAll(removeRe)) {
    const item = findItem(m[1], items);
    if (item) removeItems.push(item);
    else if (/^без/.test(m[0]) && !/^(изменени|проблем|разниц)/.test(m[1])) removeItems.push(m[1].trim());
  }
  const qtyRe = new RegExp(`(?<![а-яa-z0-9])${NUM_RE}\\s*${UNIT_WORDS}?\\s+([a-zа-я].+?)${clauseEnd}|([a-zа-я][^,.;]*?)\\s+(?:[xх×*]\\s*)?(\\d+)\\s*${UNIT_WORDS}`, 'g');
  const tq = t.replace(/через\s+\S+\s+\S+|на\s+\S+\s+(?:дн\S*|недел\S*)/g, (x) => ' '.repeat(x.length));
  for (const m of tq.matchAll(qtyRe)) {
    const phrase = m[2] ?? m[3];
    const item = findItem(phrase, items);
    if (!item || removeItems.includes(item)) continue;
    const before = tq.slice(0, m.index);
    const n = num(m[1] ?? m[4]);
    if (/ещ[её]\s*$|добав\S*\s*(ещ[её]\s*)?$|плюс\s*$/.test(before)) qtyChanges.push({ item, delta: n });
    else qtyChanges.push({ item, qty: n });
  }
  const addRe = new RegExp(`(?:добав\\S*|плюс|полож\\S*|докин\\S*|закин\\S*|захват\\S*|ещ[её]|и\\s+ещ[её])\\s+(.+?)${clauseEnd}`, 'g');
  for (const m of t.matchAll(addRe)) {
    if (/^(есть|осталось|много|полно|хватает|хватит|не(?![а-я])|рано|раз(?![а-я]))/.test(m[1])) continue;
    const phrase = m[1].replace(new RegExp(`^(?:ещ[её]\\s+)?(?:${NUM_RE}\\s*)?${UNIT_WORDS}?\\s*`), '').trim();
    const item = findItem(phrase || m[1], items);
    if (item) {
      if (!qtyChanges.some((q) => q.item === item) && !removeItems.includes(item)) qtyChanges.push({ item, delta: 1 });
    } else if (/^(добав|плюс|полож|докин|закин|захват)/.test(m[0]) || /^ещ[её]\s+(одн|пачк|упаков|бутыл|банк)/.test(m[0])) {
      addItems.push(phrase || m[1].trim());
    }
  }
  return {
    ...(removeItems.length ? { removeItems: [...new Set(removeItems)] } : {}),
    ...(addItems.length ? { addItems } : {}),
    ...(qtyChanges.length ? { qtyChanges } : {}),
  };
}

export function parseReplyFallback(text: string, context: ReplyContext): ParsedReply {
  const t = lower(text).replace(/\s+/g, ' ').trim();
  const today = context.today?.slice(0, 10) ?? localToday();
  const next = context.nextDate.slice(0, 10);
  if (!t) return { intent: 'other', args: {} };
  const cart = cartEdits(t, context.items);
  const dropsSome = (cart.removeItems ?? []).some((i) => context.items.includes(i)) && (cart.removeItems?.length ?? 0) < context.items.length;
  if (CANCEL.test(t) && !dropsSome) return { intent: 'cancel_mandate', args: {} };
  if (REFUND.test(t)) return { intent: 'refund', args: {} };
  if (SKIP_STRONG.test(t)) return { intent: 'skip', args: {} };

  const date = findDate(t, today);
  if (AWAY.test(t)) {
    // «меня не будет дома в пятницу» names the bad day, «в отъезде до 20 числа» — the earliest good one.
    const d = date ? diffDays(date, next) : 0;
    return { intent: 'postpone', args: { ...(d > 0 ? { date, days: d } : {}), ...cart } };
  }
  if (date) {
    const d = diffDays(date, next);
    const intent = d < 0 ? 'earlier' : d > 0 ? 'postpone' : cart.removeItems || cart.addItems || cart.qtyChanges ? 'edit_cart' : 'confirm';
    return { intent, args: { date, ...(d ? { days: Math.abs(d) } : {}), ...cart } };
  }
  const notMove = NOT_MOVE.test(t);
  const shift = findShift(t);
  if (!notMove && (EARLIER.test(t) || POSTPONE.test(t) || shift)) {
    const intent = EARLIER.test(t) ? 'earlier' : 'postpone';
    const days = shift;
    const args: ReplyArgs = { ...cart };
    if (days) Object.assign(args, { days, date: addDays(next, intent === 'earlier' ? -days : days) });
    return { intent, args };
  }
  if (cart.removeItems || cart.addItems || cart.qtyChanges) return { intent: 'edit_cart', args: cart };
  if (!notMove && SKIP_WEAK.test(t)) return { intent: 'skip', args: {} };
  if (notMove || CONFIRM.test(t)) return { intent: 'confirm', args: {} };
  if (EDIT_HINT.test(t)) return { intent: 'edit_cart', args: {} };
  return { intent: 'other', args: {} };
}
