// Integration layer. packages/core is pure and imported directly where used.
// I/O packages go through this port: the YooKassa client is the real MCP client when the shop
// has a token and an offline in-memory stub otherwise (demo without network); AI is packages/ai,
// which falls back to deterministic rules without an LLM key.
import { createAi, type Ai } from '@regulyar/ai';
import { createYooKassaClient, type YooKassaClient } from '@regulyar/yookassa';
import { createStubYooKassa } from './stubs/yookassa.ts';

export type { Ai, YooKassaClient };

/** Simulated ids: offline-seeded saved methods (pm_…) and everything the stub created (sim-…). */
const simId = (v: unknown) => typeof v === 'string' && (v.startsWith('sim-') || v.startsWith('pm_'));
export function isSimulatedCall(arg: unknown) {
  if (simId(arg)) return true;
  const a = arg as Record<string, unknown> | null;
  return !!a && typeof a === 'object' && (simId(a.paymentMethodId) || simId(a.paymentId) || simId(a.refundId));
}

/** Real client, except calls about simulated ids go to the stub (a real token never sees fake ids). */
function routed(real: YooKassaClient, stub: YooKassaClient): YooKassaClient {
  return new Proxy(real, {
    get: (target, name: string) => {
      const fn = (target as Record<string, unknown>)[name];
      if (typeof fn !== 'function') return fn;
      return (...args: unknown[]) => {
        const via = isSimulatedCall(args[0]) ? stub : target;
        return ((via as Record<string, unknown>)[name] as (...a: unknown[]) => unknown).apply(via, args);
      };
    },
  });
}

export interface Ports {
  /** One client per shop, from its decrypted token; null/empty token → offline stub. */
  yookassa(token: string | null): YooKassaClient;
  ai: Ai;
  /** true when this token goes to the real MCP (for "real vs simulated" on the demo page) */
  isLive(token: string | null): boolean;
}

export function createPorts(env: NodeJS.ProcessEnv): Ports {
  const url = env.YOOKASSA_MCP_URL || 'https://mcp.yookassa.ru/hackathon';
  const offline = env.YOOKASSA_OFFLINE === '1';
  const live = (token: string | null) => !!token && !offline;
  return {
    yookassa: (token) => (live(token) ? routed(createYooKassaClient({ url, token: token! }), createStubYooKassa()) : createStubYooKassa()),
    ai: createAi({ baseUrl: env.LLM_BASE_URL, apiKey: env.LLM_API_KEY, model: env.LLM_MODEL }),
    isLive: live,
  };
}
