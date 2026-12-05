// `npm run eval:llm` — scores the LLM path on the eval sets (needs LLM_API_KEY, LLM_MODEL, LLM_BASE_URL).
import { createAi } from '../index.js';
import { normalizeProductsFallback } from '../products.js';
import { parseReplyFallback } from '../reply.js';
import { productCases, productOk, replyCases, replyContext, replyOk } from './score.js';

const ai = createAi();
if (!ai.enabled) {
  console.log('LLM is not configured (LLM_API_KEY / LLM_MODEL / LLM_BASE_URL): nothing to score.');
  process.exit(0);
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: limit }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

// Free tiers rate-limit hard: keep parallel calls low.
const CONCURRENCY = Number(process.env.EVAL_CONCURRENCY ?? 2);
const pct = (n: number, d: number) => `${((100 * n) / d).toFixed(1)}% (${n}/${d})`;
const t0 = Date.now();

const replies = await mapLimit(replyCases, CONCURRENCY, async (c) => {
  const r = await ai.parseReply(c.text, replyContext);
  return { c, r, ok: r.source === 'llm' && replyOk(c, r.result), served: replyOk(c, r.result), fb: replyOk(c, parseReplyFallback(c.text, replyContext)) };
});
const products = await mapLimit(productCases, CONCURRENCY, async (c) => {
  const r = await ai.normalizeProducts(c.titles);
  return { c, r, ok: r.source === 'llm' && productOk(c, r.result.groups), served: productOk(c, r.result.groups), fb: productOk(c, normalizeProductsFallback(c.titles).groups) };
});

for (const { c, r } of replies.filter((x) => !x.ok))
  console.log(`reply miss [${r.source}${r.error ? ': ' + r.error.slice(0, 80) : ''}] «${c.text}» →`, JSON.stringify(r.result), 'expected', c.intent, JSON.stringify(c.args ?? {}));
for (const { c, r } of products.filter((x) => !x.ok))
  console.log(`product miss [${r.source}${r.error ? ': ' + r.error.slice(0, 80) : ''}]`, JSON.stringify(c.titles), JSON.stringify(r.result.groups.map((g) => g.members)));

const fellBack = [...replies, ...products].filter((x) => x.r.source === 'fallback').length;
console.log(`\nmodel: ${process.env.LLM_MODEL} · ${((Date.now() - t0) / 1000).toFixed(0)} s · fell back: ${fellBack}`);
for (const [name, rows] of [['replies', replies], ['products', products]] as const)
  for (const set of ['tuned', 'holdout'] as const) {
    const xs = (rows as { c: { set?: string }; ok: boolean; served: boolean; fb: boolean }[]).filter((x) => (x.c.set ?? 'tuned') === set);
    const n = (k: 'ok' | 'served' | 'fb') => pct(xs.filter((x) => x[k]).length, xs.length);
    // LLM = answered by the model and right; served = what callers get (model, or fallback on timeout/429); fallback = rules only.
    console.log(`${name.padEnd(8)} ${set.padEnd(7)} LLM ${n('ok')} · served ${n('served')} · fallback ${n('fb')}`);
  }
