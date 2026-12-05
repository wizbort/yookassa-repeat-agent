import { describe, expect, test } from 'vitest';
import { cleanCatalogFallback, createAi, explainOfferFallback, extractPackSize, normalizeProductsFallback, parsePrice, parseVat } from '../src/index.js';

const offer = { productTitle: 'Наполнитель Cat\'s Best 10 л', intervalDays: 21, budgetPerOrder: 300_000, budgetPerMonth: 1_000_000, basedOn: 3 };

/** fetch stub answering every call with the given model content (or HTTP status). */
const fakeFetch = (content: unknown, status = 200) => {
  const calls: unknown[] = [];
  const impl = (async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    const body = { choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] };
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { impl, calls };
};
const aiWith = (content: unknown, status = 200) => {
  const f = fakeFetch(content, status);
  return { ai: createAi({ apiKey: 'test', model: 'm', baseUrl: 'http://llm.test/v1', fetchImpl: f.impl }), calls: f.calls };
};
const noKey = createAi({ apiKey: '', model: '' });

describe('text helpers', () => {
  test('pack sizes', () => {
    expect(extractPackSize('Вода 19л')).toEqual({ value: 19, unit: 'l' });
    expect(extractPackSize('Молоко 500 мл')).toEqual({ value: 0.5, unit: 'l' });
    expect(extractPackSize('Омега 60 таб')).toEqual({ value: 60, unit: 'pcs' });
    expect(extractPackSize('Корм 12 шт по 85 г')).toEqual({ value: 85, unit: 'g' });
    expect(extractPackSize('Lavazza Oro')).toBeNull();
  });
  test('product key excludes pack size; groups stay split by pack', () => {
    const { groups } = normalizeProductsFallback(['RC Urinary 2кг', 'Роял Канин Уринари S/O 2 кг', 'Royal Canin Urinary 4 kg', 'Royal Canin Sterilised 2 кг']);
    expect(groups).toHaveLength(3);
    const [two, four, other] = groups;
    expect(two.packSize).toEqual({ value: 2, unit: 'kg' });
    expect(four.packSize).toEqual({ value: 4, unit: 'kg' });
    expect(two.key).toBe(four.key);
    expect(other.key).not.toBe(two.key);
    expect(two.key).not.toMatch(/\d/);
  });
  test('prices are exact kopecks', () => {
    expect(parsePrice('1 290,50 ₽')).toBe(129050);
    expect(parsePrice('1290.5')).toBe(129050);
    expect(parsePrice('990 руб.')).toBe(99000);
    expect(parsePrice('по запросу')).toBeNull();
  });
  test('vat codes', () => {
    expect(parseVat('Без НДС', 4)).toBe(1);
    expect(parseVat('20%', 1)).toBe(4);
    expect(parseVat('22%', 1)).toBe(11);
    expect(parseVat('', 1)).toBe(1);
  });
});

describe('fallbacks', () => {
  test('cleanCatalog tolerates messy headers, section rows and bad prices', () => {
    const { products, warnings } = cleanCatalogFallback([
      { 'Наименование товара ': 'КОРМА ДЛЯ КОШЕК', 'Цена, руб': '' },
      { 'Наименование товара ': 'Royal Canin Urinary 2кг', 'Цена, руб': '2 490,00', 'Арт.': 'RC-2', 'Ставка НДС': '20%' },
      { 'Наименование товара ': 'Наполнитель Fiory 10 л', 'Цена, руб': 'договорная', 'Арт.': 'F-10' },
      { 'Наименование товара ': 'Наполнитель Cat\'s Best 10 л', 'Цена, руб': '1290', 'Арт.': '' },
    ]);
    expect(products).toHaveLength(2);
    expect(products[0]).toMatchObject({ sku: 'RC-2', price: 249000, category: 'КОРМА ДЛЯ КОШЕК', packSize: { value: 2, unit: 'kg' }, vatCode: 4, paymentSubject: 'commodity' });
    expect(products[1]).toMatchObject({ sku: 'AUTO-4', price: 129000 });
    expect(warnings.join('\n')).toMatch(/договорная/);
    expect(warnings.join('\n')).toMatch(/AUTO-4/);
  });

  test('cleanCatalog finds the header row in an XLSX export with letter keys', () => {
    const { products } = cleanCatalogFallback([
      { A: 'Прайс-лист ООО Хвост', B: '' },
      { A: 'Товар', B: 'Цена' },
      { A: 'Вода Шишкин Лес 19 л', B: '450' },
    ]);
    expect(products).toEqual([expect.objectContaining({ title: 'Вода Шишкин Лес 19 л', price: 45000, category: 'Вода' })]);
  });

  test('classifyPurchase', async () => {
    const r = (h: { title: string; qty: number; date: string }[]) => noKey.classifyPurchase(h).then((x) => x.result.kind);
    expect(await r([{ title: 'Корм 2 кг', qty: 1, date: '2026-10-01' }, { title: 'Корм 2 кг', qty: 1, date: '2026-10-22' }])).toBe('regular');
    expect(await r([{ title: 'Корм 2 кг', qty: 1, date: '2026-10-01' }])).toBe('one_off');
    expect(await r([{ title: 'Подарочный набор лакомств', qty: 1, date: '2026-12-01' }])).toBe('gift');
  });

  test('explainOffer explains the calculation, uses code amounts, never mentions health', () => {
    const text = explainOfferFallback(offer);
    expect(text).toMatch(/раз в 3 недели/);
    expect(text).toMatch(/3 покупкам/);
    expect(text).toContain('3 000 ₽');
    expect(text).toContain('10 000 ₽');
    expect(text.endsWith('Создать поручение?')).toBe(true);
    expect(text).not.toMatch(/здоров|болез|ветеринар/i);
  });

  test('suggestSubstitute prefers same brand and close pack in the same category', async () => {
    const item = { sku: 'a', title: 'Royal Canin Urinary 2 кг', category: 'Корма', packSize: { value: 2, unit: 'kg' as const } };
    const catalog = [
      item,
      { sku: 'b', title: 'Whiskas Urinary 2 кг', category: 'Корма', packSize: { value: 2, unit: 'kg' as const } },
      { sku: 'c', title: 'Royal Canin Urinary 4 кг', category: 'Корма', packSize: { value: 4, unit: 'kg' as const } },
      { sku: 'd', title: 'Royal Canin Urinary 15 кг', category: 'Корма', packSize: { value: 15, unit: 'kg' as const } },
      { sku: 'e', title: 'Royal Canin лоток', category: 'Аксессуары', packSize: null },
      { sku: 'f', title: 'Royal Canin Urinary 2 кг (уценка)', category: 'Корма', packSize: { value: 2, unit: 'kg' as const }, inStock: false },
    ];
    const { result, source } = await noKey.suggestSubstitute(item, catalog);
    expect(source).toBe('fallback');
    expect(result?.product.sku).toBe('c');
    expect(result?.packRatio).toBe(2);
    expect(result?.reason).toMatch(/4 кг вместо 2 кг/);
    expect((await noKey.suggestSubstitute(item, [item])).result).toBeNull();
  });
});

describe('LLM path', () => {
  const ctx = { items: ['Корм Royal Canin 2 кг', 'Наполнитель Fiory 10 л'], nextDate: '2026-12-11', today: '2026-12-08' };

  test('no key → fallback without network', async () => {
    expect(noKey.enabled).toBe(false);
    expect(await noKey.parseReply('да', ctx)).toEqual({ result: { intent: 'confirm', args: {} }, source: 'fallback' });
  });

  test('valid JSON → llm; code fixes the direction and days of a date', async () => {
    const { ai, calls } = aiWith('```json\n{"intent":"postpone","args":{"date":"2026-12-09","removeItems":[]}}\n```');
    const r = await ai.parseReply('привезите в среду', ctx);
    expect(r).toEqual({ result: { intent: 'earlier', args: { date: '2026-12-09', days: 2 } }, source: 'llm' });
    expect(calls[0]).toMatchObject({ model: 'm', temperature: 0, response_format: { type: 'json_object' } });
  });

  test('a named date turns edit_cart into postpone and keeps the cart edit', async () => {
    const r = await aiWith({ intent: 'edit_cart', args: { removeItems: ['Наполнитель Fiory 10 л'] } }).ai.parseReply('перенеси на понедельник, без наполнителя', ctx);
    expect(r.result).toEqual({ intent: 'postpone', args: { date: '2026-12-14', days: 3, removeItems: ['Наполнитель Fiory 10 л'] } });
  });

  test('accepts a full /chat/completions endpoint and gives up at once on 429', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => (urls.push(url), new Response('rate limited', { status: 429 }))) as typeof fetch;
    const ai = createAi({ apiKey: 'k', model: 'm', baseUrl: 'https://proxy.test/v1/chat/completions/', fetchImpl });
    expect((await ai.parseReply('да', ctx)).source).toBe('fallback');
    expect(urls).toEqual(['https://proxy.test/v1/chat/completions']);
  });

  test('invalid output is retried once without response_format, then falls back', async () => {
    const { ai, calls } = aiWith({ intent: 'maybe' });
    const r = await ai.parseReply('больше не надо', ctx);
    expect(calls).toHaveLength(2);
    expect(calls[1]).not.toHaveProperty('response_format');
    expect(r.source).toBe('fallback');
    expect(r.result.intent).toBe('cancel_mandate');
    expect(r.error).toBeTruthy();
  });

  test('HTTP error → fallback', async () => {
    const r = await aiWith('nope', 500).ai.explainOffer(offer);
    expect(r.source).toBe('fallback');
    expect(r.result).toBe(explainOfferFallback(offer));
  });

  test('offer text with an invented amount or health words is rejected', async () => {
    const bad = 'Наполнитель уходит раз в 3 недели. Бюджет до 3 000 ₽ за раз и 10 000 ₽ в месяц, доставка 300 ₽. Создать поручение?';
    expect((await aiWith({ text: bad }).ai.explainOffer(offer)).source).toBe('fallback');
    const sick = 'Похоже, у кошки проблемы с почками. Бюджет до 3 000 ₽ за раз и 10 000 ₽ в месяц. Создать поручение?';
    expect((await aiWith({ text: sick }).ai.explainOffer(offer)).source).toBe('fallback');
    const good = 'Вы берёте наполнитель примерно раз в 3 недели — посчитали по 3 покупкам. Перед каждой доставкой спросим. Бюджет: до 3 000 ₽ за раз и 10 000 ₽ в месяц. Создать поручение?';
    expect(await aiWith({ text: good }).ai.explainOffer(offer)).toEqual({ result: good, source: 'llm' });
  });

  test('normalizeProducts: LLM groups must cover every title once; key is computed by code', async () => {
    const titles = ['RC Urinary 2кг', 'Royal Canin Urinary 2kg'];
    const ok = await aiWith({ groups: [{ canonicalTitle: 'Royal Canin Urinary 2 кг', members: titles }] }).ai.normalizeProducts(titles);
    expect(ok.source).toBe('llm');
    expect(ok.result.groups[0]).toMatchObject({ members: titles, packSize: { value: 2, unit: 'kg' } });
    expect(ok.result.groups[0].key).toBe(normalizeProductsFallback(['Royal Canin Urinary 4 кг']).groups[0].key);
    const lost = await aiWith({ groups: [{ canonicalTitle: 'x', members: [titles[0]] }] }).ai.normalizeProducts(titles);
    expect(lost.source).toBe('fallback');
  });

  test('cleanCatalog: LLM only enriches category and description, never price', async () => {
    const rows = [{ Товар: 'Вода Шишкин Лес 19 л', Цена: '450', Артикул: 'W19' }];
    const r = await aiWith({ items: [{ sku: 'W19', category: 'Питьевая вода', description: 'Бутыль 19 л для кулера.', price: 1 }] }).ai.cleanCatalog(rows);
    expect(r.source).toBe('llm');
    expect(r.result.products[0]).toMatchObject({ sku: 'W19', price: 45000, category: 'Питьевая вода', description: 'Бутыль 19 л для кулера.' });
  });

  test('suggestSubstitute: LLM picks only among code candidates', async () => {
    const item = { title: 'Корм А 2 кг', category: 'Корма', packSize: { value: 2, unit: 'kg' as const } };
    const catalog = [
      { title: 'Корм Б 2 кг', category: 'Корма', packSize: { value: 2, unit: 'kg' as const } },
      { title: 'Корм В 3 кг', category: 'Корма', packSize: { value: 3, unit: 'kg' as const } },
    ];
    const r = await aiWith({ index: 1, reason: 'Похожий корм в упаковке побольше.' }).ai.suggestSubstitute(item, catalog);
    expect(r).toMatchObject({ source: 'llm', result: { product: catalog[1], packRatio: 1.5 } });
    expect((await aiWith({ index: 7, reason: 'x' }).ai.suggestSubstitute(item, catalog)).source).toBe('fallback');
  });
});
