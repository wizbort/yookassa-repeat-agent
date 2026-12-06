// LLM calls for the demo: cached by content hash (same price list / same offer → instant AI output),
// time-boxed, one retry when the first try fails fast. A late LLM answer still fills the cache,
// so the next run shows AI output even if this one fell back.
import { createHash } from 'node:crypto';
import type { Ctx } from './ctx.ts';
import recorded from './demo-fixtures/ai.json' with { type: 'json' };

const keyOf = (kind: string, input: unknown) => createHash('sha256').update(kind + JSON.stringify(input)).digest('hex');

/** Real LLM outputs recorded for the web demo's sample price lists and tour offer (see the file's note). */
const FIXTURES = new Map(recorded.fixtures.map((f) => [keyOf(f.kind, f.input), f.result as unknown]));

/**
 * DEMO_MODE: the recorded real output for this exact input, if any. The offer text comes after a
 * short pause (DEMO_AI_DELAY_MS, default 5 s), like a live answer, without calling the LLM.
 */
export async function aiFixture<T>(ctx: Ctx, kind: string, input: unknown): Promise<{ result: T; source: 'llm' } | null> {
  if (!ctx.config.demoMode) return null;
  const hit = FIXTURES.get(keyOf(kind, input));
  if (hit === undefined) return null;
  if (kind === 'explainOffer') await new Promise((r) => setTimeout(r, Number(process.env.DEMO_AI_DELAY_MS ?? 5000)));
  return { result: hit as T, source: 'llm' };
}

type AiOut<T> = { result: T; source: 'llm' | 'fallback'; error?: string };

export async function aiCached<T>(ctx: Ctx, kind: string, input: unknown, call: () => Promise<AiOut<T>>, timeoutMs: number): Promise<AiOut<T> | null> {
  const fixture = await aiFixture<T>(ctx, kind, input);
  if (fixture) return fixture;
  const key = keyOf(kind, input);
  const hit = ctx.db.get<{ value: string }>('SELECT value FROM ai_cache WHERE key = ?', key);
  if (hit) return { result: JSON.parse(hit.value) as T, source: 'llm' };

  const store = (r: AiOut<T>) => {
    if (r.source === 'llm') ctx.db.run('INSERT OR REPLACE INTO ai_cache (key, value, created_at) VALUES (?, ?, ?)', key, JSON.stringify(r.result), new Date().toISOString());
    return r;
  };
  const deadline = Date.now() + timeoutMs;
  let last: AiOut<T> | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const left = deadline - Date.now();
    if (left < 2000) break;
    const p = call().then(store, () => null);
    const r = await Promise.race([p, new Promise<null>((res) => setTimeout(() => res(null), left).unref())]);
    if (!r) return last; // timed out; p keeps running and caches a late LLM answer
    last = r;
    if (r.source === 'llm') return r;
  }
  return last;
}
