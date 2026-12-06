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

LLM call: `POST {LLM_BASE_URL}/chat/completions` (a full `…/chat/completions` URL is accepted too), `temperature 0`, JSON output validated with zod, timeout 15 s (`LLM_TIMEOUT_MS` overrides it). On a bad answer it retries once without `response_format`, then falls back. On 401/403/429 it falls back at once, with no retry. In `parseReply` the model chooses the intent and the items, and code sets the date and its direction.

## Evals

Each set has **tuned** cases, written while building the fallback rules, and **holdout** cases (`"set": "holdout"`), written afterwards and never tuned on. The holdout shows the real gap between the rules and the model.

- `src/evals/replies.json` has 85 Russian replies (60 tuned, 25 holdout). `src/evals/products.json` has 34 title-grouping cases (22 tuned, 12 holdout).
- `npm test -w @regulyar/ai` runs the fallbacks. It fails below 90% on tuned replies or 85% on tuned titles, and only reports the holdout scores.
- `npm run eval:llm -w @regulyar/ai` scores the LLM path. It reads the repo-root `.env`; `EVAL_CONCURRENCY` sets parallel calls, default 2.

Results on 06.12.2026 with `nvidia/nemotron-3-ultra-550b-a55b:free` (443 s). **LLM** = answered by the model and correct. **Served** = what callers actually get: the model's answer, or the fallback after a timeout or 429.

| Set | LLM | Served | Fallback only |
|---|---|---|---|
| Replies, tuned (60) | 96.7% | 100% | 100% |
| Replies, holdout (25) | 96.0% | 100% | 60.0% |
| Titles, tuned (22) | 100% | 100% | 95.5% |
| Titles, holdout (12) | 100% | 100% | 58.3% |

All 3 LLM misses in that run were free-tier timeouts that the fallback then answered correctly. The model made no wrong answers.
