// AI adapter: LLM when a key is configured, deterministic fallback otherwise or on any failure.
// The model never produces money amounts, dates of charges or prices — those come from code.
import { z } from 'zod';
import { cleanCatalogFallback, guessCategory, type CleanCatalog } from './catalog.js';
import { createLlm, type LlmConfig } from './llm.js';
import { describeSubstitute, groupOf, normalizeProductsFallback, substituteCandidates, suggestSubstituteFallback, type CatalogItem, type ProductGroup, type Substitute } from './products.js';
import { classifyPurchaseFallback, explainOfferFallback, intervalText, offerTextIsSafe, type Classification, type OfferInput, type PurchaseLine } from './purchase.js';
import { addDays, localToday, parseReplyFallback, type ParsedReply, type ReplyArgs, type ReplyContext } from './reply.js';
import { rubles } from './text.js';

export * from './catalog.js';
export * from './products.js';
export * from './purchase.js';
export * from './reply.js';
export { extractPackSize, productKey, type PackSize } from './text.js';
export type { LlmConfig } from './llm.js';

export interface AiResult<T> {
  result: T;
  source: 'llm' | 'fallback';
  /** Why the LLM path was not used, when it was attempted. */
  error?: string;
}

const PERSONAL = 'Только предлагай, ничего не утверждай за покупателя. Никогда не делай выводов о здоровье людей или животных.';
const INTENTS = ['confirm', 'earlier', 'postpone', 'skip', 'edit_cart', 'cancel_mandate', 'refund', 'other'] as const;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const WEEKDAY = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const weekday = (d: string) => WEEKDAY[new Date(d.slice(0, 10) + 'T00:00:00Z').getUTCDay()];

export function createAi(cfg: LlmConfig = {}) {
  const llm = createLlm({
    baseUrl: cfg.baseUrl ?? process.env.LLM_BASE_URL,
    apiKey: cfg.apiKey ?? process.env.LLM_API_KEY,
    model: cfg.model ?? process.env.LLM_MODEL,
    fetchImpl: cfg.fetchImpl,
    timeoutMs: cfg.timeoutMs ?? (Number(process.env.LLM_TIMEOUT_MS) || undefined),
  });

  async function run<T>(viaLlm: ((call: NonNullable<typeof llm>) => Promise<T>) | null, fallback: () => T): Promise<AiResult<T>> {
    if (!llm || !viaLlm) return { result: fallback(), source: 'fallback' };
    try {
      return { result: await viaLlm(llm), source: 'llm' };
    } catch (e) {
      return { result: fallback(), source: 'fallback', error: e instanceof Error ? e.message : String(e) };
    }
  }

  return {
    enabled: Boolean(llm),

    normalizeProducts(titles: string[]): Promise<AiResult<{ groups: ProductGroup[] }>> {
      const uniq = [...new Set(titles.map((t) => t.trim()).filter(Boolean))];
      // ponytail: one request for the whole list; chunk by category if price lists exceed ~200 titles.
      return run(uniq.length && uniq.length <= 200 ? async (call) => {
        const out = await call(
          'Ты приводишь в порядок названия товаров магазина. Объедини в группу названия ОДНОГО И ТОГО ЖЕ товара (марка, линейка, вкус, фасовка), ' +
            'записанные по-разному: латиница и кириллица, сокращения (RC = Royal Canin), опечатки, лишние слова. Разная фасовка или разный вкус — разные группы. ' +
            'Формат: {"groups":[{"canonicalTitle":"понятное название с фасовкой","members":["исходные строки без изменений"]}]}. Каждая исходная строка — ровно в одной группе.',
          JSON.stringify(uniq),
          z.object({ groups: z.array(z.object({ canonicalTitle: z.string().min(1), members: z.array(z.string()).min(1) })) }),
        );
        const members = out.groups.flatMap((g) => g.members);
        if (members.length !== uniq.length || new Set(members).size !== uniq.length || !members.every((m) => uniq.includes(m)))
          throw new Error('LLM groups do not cover the input titles exactly once');
        return { groups: out.groups.map((g) => groupOf(g.members, g.canonicalTitle)) };
      } : null, () => normalizeProductsFallback(uniq));
    },

    classifyPurchase(history: PurchaseLine[]): Promise<AiResult<Classification>> {
      return run(history.length ? (call) => call(
        'По истории покупок одного товара одним покупателем определи: regular — покупает повторно с примерно постоянным интервалом; ' +
          'one_off — разовая покупка; gift — подарок (подарочные слова, наборы, нетипичный для покупателя товар). ' +
          `${PERSONAL} Формат: {"kind":"regular|one_off|gift","reason":"коротко по-русски"}.`,
        JSON.stringify(history),
        z.object({ kind: z.enum(['regular', 'one_off', 'gift']), reason: z.string().min(1).max(300) }),
      ) : null, () => classifyPurchaseFallback(history));
    },

    parseReply(text: string, context: ReplyContext): Promise<AiResult<ParsedReply>> {
      const today = context.today?.slice(0, 10) ?? localToday();
      const next = context.nextDate.slice(0, 10);
      return run(text.trim() ? async (call) => {
        const out = await call(
          'Покупатель отвечает на напоминание о регулярной доставке. Определи намерение: confirm — согласен, везите как есть; ' +
            'earlier — привезти раньше (закончилось); postpone — позже (ещё есть); skip — пропустить только эту доставку; ' +
            'edit_cart — поменять состав или количество; cancel_mandate — отказаться от регулярных доставок совсем; ' +
            'refund — вернуть деньги / не привезли / брак; other — вопрос, благодарность («спасибо, всё пришло»), просьба связаться или непонятно. ' +
            'Если покупатель согласен, но меняет состав — edit_cart. Если не будет дома или уезжает — postpone. ' +
            `args: date — новая дата доставки YYYY-MM-DD, если названа (сегодня ${today}, ${weekday(today)}; запланировано на ${next}, ${weekday(next)}; ` +
            `календарь: ${Array.from({ length: 14 }, (_, i) => addDays(today, i + 1)).map((d) => `${d} ${weekday(d)}`).join(', ')}); ` +
            'days — на сколько дней сдвинуть, если сказано относительно; ' +
            'removeItems / addItems — товары (для товаров из корзины пиши название точно как в корзине); qtyChanges — [{"item","qty"}] новое количество или [{"item","delta"}] «ещё N». ' +
            'Формат: {"intent":"...","args":{...}}. Пустые поля не пиши.',
          JSON.stringify({ text, cart: context.items }),
          z.object({
            intent: z.enum(INTENTS),
            args: z.object({
              days: z.number().int().optional(),
              date: isoDate.optional(),
              removeItems: z.array(z.string()).optional(),
              addItems: z.array(z.string()).optional(),
              qtyChanges: z.array(z.object({ item: z.string(), qty: z.number().int().nonnegative().optional(), delta: z.number().int().optional() })).optional(),
            }).default({}),
          }),
        );
        // Dates are arithmetic: the model picks the intent and items, code picks the date and direction.
        const args: ReplyArgs = { ...out.args, days: out.args?.days ? Math.min(Math.abs(out.args.days), 365) : undefined };
        for (const k of ['removeItems', 'addItems', 'qtyChanges'] as const) if (!args[k]?.length) delete args[k];
        const coded = parseReplyFallback(text, context).args;
        const moves = ['earlier', 'postpone', 'confirm', 'edit_cart'].includes(out.intent);
        if (moves && coded.date) Object.assign(args, { date: coded.date, days: coded.days });
        else if (moves && args.days && !args.date && out.intent !== 'confirm' && out.intent !== 'edit_cart')
          args.date = addDays(next, out.intent === 'earlier' ? -args.days : args.days);
        if (!args.days) delete args.days;
        if (!args.date) return { intent: out.intent, args };
        const d = Math.round((Date.parse(args.date) - Date.parse(next)) / 86_400_000);
        if (d === 0) {
          // «не будет дома в пятницу» names the bad day: keep postpone, drop the date.
          if (out.intent === 'earlier' || out.intent === 'postpone') delete args.date;
          delete args.days;
          return { intent: out.intent, args };
        }
        args.days = Math.abs(d);
        // A new date wins over «confirm» / «edit_cart»: cart edits ride along in args.
        return { intent: d < 0 ? 'earlier' : 'postpone', args };
      } : null, () => parseReplyFallback(text, context));
    },

    explainOffer(input: OfferInput): Promise<AiResult<string>> {
      return run(async (call) => {
        const out = await call(
          'Напиши покупателю короткое (2–3 предложения) дружелюбное предложение регулярной доставки на «вы». ' +
            'Объясни расчёт: как часто он покупает и по скольким покупкам это посчитано. Скажи, что перед каждой доставкой спросим и без согласия не спишем. ' +
            'Суммы бюджета вставь ровно как даны, других сумм не пиши. Закончи вопросом «Создать поручение?». ' +
            `${PERSONAL} Формат: {"text":"..."}.`,
          JSON.stringify({
            товар: input.productTitle,
            интервал: intervalText(input.intervalDays),
            покупок_в_расчёте: input.basedOn,
            бюджет_за_раз: rubles(input.budgetPerOrder),
            бюджет_в_месяц: rubles(input.budgetPerMonth),
          }),
          z.object({ text: z.string().min(20) }),
        );
        if (!offerTextIsSafe(out.text, input)) throw new Error('LLM offer text failed the safety check (amounts, question or health words)');
        return out.text.trim();
      }, () => explainOfferFallback(input));
    },

    async cleanCatalog(rows: Record<string, string>[], opts: { defaultVatCode?: number } = {}): Promise<AiResult<CleanCatalog>> {
      const base = cleanCatalogFallback(rows, opts);
      const todo = base.products.filter((p) => p.category === guessCategory(p.title) || p.description.startsWith(p.title)).slice(0, 150);
      return run(todo.length ? async (call) => {
        const out = await call(
          'Ты помогаешь магазину навести порядок в прайс-листе. Для каждого товара дай короткую категорию для витрины (2–3 слова, по-русски, единообразно) ' +
            'и описание в 1–2 предложения без выдуманных характеристик и без медицинских обещаний. Цены и артикулы не меняй. ' +
            'Формат: {"items":[{"sku":"...","category":"...","description":"..."}]}.',
          JSON.stringify(todo.map(({ sku, title, category }) => ({ sku, title, category }))),
          z.object({ items: z.array(z.object({ sku: z.string(), category: z.string().min(1).max(60), description: z.string().min(1).max(400) })) }),
        );
        const bySku = new Map(out.items.map((i) => [i.sku, i]));
        if (!todo.some((p) => bySku.has(p.sku))) throw new Error('LLM returned no known SKUs');
        const touched = new Set(todo.map((p) => p.sku));
        return {
          warnings: base.warnings,
          products: base.products.map((p) => {
            const e = touched.has(p.sku) ? bySku.get(p.sku) : undefined;
            return e ? { ...p, category: e.category.trim(), description: e.description.trim() } : p;
          }),
        };
      } : null, () => base);
    },

    suggestSubstitute<T extends CatalogItem>(product: CatalogItem, catalog: T[]): Promise<AiResult<Substitute<T> | null>> {
      const candidates = substituteCandidates(product, catalog).slice(0, 5);
      return run(candidates.length > 1 ? async (call) => {
        const out = await call(
          'Товара нет в наличии. Выбери лучшую замену из кандидатов (той же категории): ближе по марке, назначению и фасовке. ' +
            'reason — одно предложение для покупателя по-русски, без цен и без выводов о здоровье. Формат: {"index":0,"reason":"..."}.',
          JSON.stringify({
            нет_в_наличии: { title: product.title, category: product.category },
            кандидаты: candidates.map((c, index) => ({ index, title: c.item.title })),
          }),
          z.object({ index: z.number().int().min(0).max(candidates.length - 1), reason: z.string().min(1).max(300) }),
        );
        const c = candidates[out.index];
        return { product: c.item, reason: out.reason.trim() || describeSubstitute(product, c.item, c.ratio), packRatio: c.ratio };
      } : null, () => suggestSubstituteFallback(product, catalog));
    },
  };
}

export type Ai = ReturnType<typeof createAi>;
