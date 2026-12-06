// OpenAI-compatible chat completions client (Yandex AI Studio, Groq, OpenAI) with JSON output.
import type { z } from 'zod';

export interface LlmConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export type Llm = <T>(system: string, user: string, schema: z.ZodType<T>) => Promise<T>;

/** First JSON object in the reply; tolerates ```json fences and chatter around it. */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('no JSON object in model reply');
  return JSON.parse(text.slice(start, end + 1));
}

/** Returns null when no key is configured: every caller then uses its deterministic fallback. */
export function createLlm(cfg: LlmConfig): Llm | null {
  const { apiKey, model } = cfg;
  if (!apiKey || !model) return null;
  const base = (cfg.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const url = /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
  const fetchImpl = cfg.fetchImpl ?? fetch;
  const timeoutMs = cfg.timeoutMs ?? 15_000;

  return async (system, user, schema) => {
    let lastError: unknown;
    // Attempt 2 drops response_format: some compatible providers reject it.
    for (const jsonMode of [true, false]) {
      try {
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model,
            temperature: 0,
            messages: [
              { role: 'system', content: system + '\nОтвечай только одним JSON-объектом без пояснений.' },
              { role: 'user', content: user },
            ],
            ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
          const err = new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
          // Rate limit or bad key: retrying only delays the fallback.
          if ([401, 403, 429].includes(res.status)) throw Object.assign(err, { final: true });
          throw err;
        }
        const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
        const content = body.choices?.[0]?.message?.content;
        if (!content) throw new Error('LLM reply has no content');
        return schema.parse(extractJson(content));
      } catch (e) {
        lastError = e;
        if ((e as { final?: boolean }).final) break;
      }
    }
    throw lastError;
  };
}
