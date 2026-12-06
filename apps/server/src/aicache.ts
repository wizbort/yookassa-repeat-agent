// LLM calls for the demo: cached by content hash (same price list / same offer → instant AI output),
// time-boxed, one retry when the first try fails fast. A late LLM answer still fills the cache,
// so the next run shows AI output even if this one fell back.
import { createHash } from 'node:crypto';
import type { Ctx } from './ctx.ts';

type AiOut<T> = { result: T; source: 'llm' | 'fallback'; error?: string };

export async function aiCached<T>(ctx: Ctx, kind: string, input: unknown, call: () => Promise<AiOut<T>>, timeoutMs: number): Promise<AiOut<T> | null> {
  const key = createHash('sha256').update(kind + JSON.stringify(input)).digest('hex');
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
