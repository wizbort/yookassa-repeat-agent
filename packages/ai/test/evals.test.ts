import { expect, test } from 'vitest';
import { normalizeProductsFallback, parseReplyFallback } from '../src/index.js';
import { productCases, productOk, replyCases, replyContext, replyOk, score } from '../src/evals/score.js';

test(`reply eval: fallback ≥ 90% on ${replyCases.length} replies`, async () => {
  const { accuracy, failed } = await score(replyCases, async (c) => replyOk(c, parseReplyFallback(c.text, replyContext)));
  for (const c of failed) console.log('reply miss:', c.text, '→', JSON.stringify(parseReplyFallback(c.text, replyContext)), 'expected', c.intent, JSON.stringify(c.args ?? {}));
  console.log(`reply fallback accuracy ${(accuracy * 100).toFixed(1)}%`);
  expect(accuracy).toBeGreaterThanOrEqual(0.9);
});

test(`product eval: fallback ≥ 85% on ${productCases.length} title cases`, async () => {
  const { accuracy, failed } = await score(productCases, async (c) => productOk(c, normalizeProductsFallback(c.titles).groups));
  for (const c of failed) console.log('product miss:', JSON.stringify(c.titles), JSON.stringify(normalizeProductsFallback(c.titles).groups.map((g) => [g.key, g.members])));
  console.log(`product fallback accuracy ${(accuracy * 100).toFixed(1)}%`);
  expect(accuracy).toBeGreaterThanOrEqual(0.85);
});
