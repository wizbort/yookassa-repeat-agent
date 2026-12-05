# @regulyar/ai

The AI layer of Регуляр. Each method calls an OpenAI-compatible LLM when one is configured. With no key, or on any failure, it uses a deterministic fallback, so the product works without a model.

**Rule:** the model never produces money amounts, prices or charge decisions. Prices are parsed by code. Dates are worked out by code. Offer amounts are formatted by code, and the model's text is rejected if it changes them or mentions health.

```ts
import { createAi } from '@regulyar/ai';
const ai = createAi(); // reads LLM_BASE_URL, LLM_API_KEY, LLM_MODEL; or pass { baseUrl, apiKey, model, fetchImpl }
const { result, source } = await ai.parseReply('перенеси на понедельник, без наполнителя', {
  items: ['Наполнитель Cat\'s Best 10 л', 'Корм Royal Canin Urinary 2 кг'],
  nextDate: '2026-12-11',
  today: '2026-12-08', // optional, defaults to the current date
});
// → { intent: 'postpone', args: { date: '2026-12-14', days: 3, removeItems: ['Наполнитель Cat\'s Best 10 л'] } }, source: 'fallback' | 'llm'
```

Every method returns `{ result, source: 'llm' | 'fallback', error? }`. `error` says why the LLM path was not used, when it was tried.

| Method | Result |
|---|---|
| `normalizeProducts(titles)` | `{ groups: [{ key, canonicalTitle, members, packSize }] }`. One group per pack size. The key is computed by code (brand aliases, transliteration, phonetic tokens) and excludes pack size: 2 kg and 4 kg of one product share it. |
| `classifyPurchase(history)` | `{ kind: 'regular' \| 'one_off' \| 'gift', reason }` for one product's purchases. |
| `parseReply(text, { items, nextDate, today? })` | `{ intent, args: { date?, days?, removeItems?, addItems?, qtyChanges? } }`. `date` is the new delivery date (YYYY-MM-DD). `days` is the shift from `nextDate`; the intent gives its direction. `qtyChanges` holds `{ item, qty }` (new amount) or `{ item, delta }` («ещё одну»). |
| `explainOffer({ productTitle, intervalDays, budgetPerOrder, budgetPerMonth, basedOn })` | Short Russian text that ends with «Создать поручение?». Budgets are in kopecks. |
| `cleanCatalog(rows, { defaultVatCode? })` | `{ products: [{ sku, title, price (kopecks), category, packSize, description, paymentSubject, vatCode }], warnings }`. It handles Russian headers, XLSX letter keys, section rows and «1 290,00 ₽». The LLM only fills in category and description. |
| `suggestSubstitute(product, catalog)` | `{ product, reason, packRatio } \| null`. It looks in the same category with a pack of 0.4×–2.5× and prefers the same brand. The LLM may only choose among the candidates code found. `packRatio` lets core recalculate the interval. |

LLM call: `POST {LLM_BASE_URL}/chat/completions`, `temperature 0`, JSON output validated with zod, 15 s timeout. On failure it retries once without `response_format`, then falls back. `LLM_BASE_URL` defaults to OpenAI. Yandex AI Studio, Groq and others work through their OpenAI-compatible URLs.

## Evals

- `src/evals/replies.json` has 60 Russian replies; `src/evals/products.json` has 22 title-grouping cases.
- `npm test -w @regulyar/ai` runs the fallbacks on both sets. It fails below 90% on replies or 85% on titles. Current results: replies 100%, titles 95.5% (the miss is «Hill's Science» vs «Хиллс Сайнс», left for the LLM).
- `npm run eval:llm -w @regulyar/ai` scores the LLM path against the same sets. It reads the repo-root `.env` and prints each miss and the fallback score next to the LLM score.
