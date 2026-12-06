import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, auth, httpApi, withDemoFallback } from './api';

// Node ≥ 25 defines its own global localStorage (undefined without --localstorage-file) that hides jsdom's.
const dom = (globalThis as unknown as { jsdom: { window: Window } }).jsdom.window;
Object.defineProperty(globalThis, 'localStorage', { value: dom.localStorage, configurable: true });

const realFetch = globalThis.fetch;
afterEach(() => {
  // Not vi.unstubAllGlobals(): under Node 26 it also drops jsdom's storage getters.
  globalThis.fetch = realFetch;
  sessionStorage.clear();
  localStorage.clear();
});

function stubFetch(status = 200, body: unknown = {}, headers: Record<string, string> = {}) {
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers }));
  globalThis.fetch = fetch;
  return fetch;
}

describe('auth', () => {
  it('takes ?t= from the bot link into sessionStorage and removes it from the URL', () => {
    history.replaceState(null, '', '/s/hvost?t=signed123&x=1');
    auth.captureLinkToken();
    expect(auth.buyerToken()).toBe('signed123');
    expect(location.search).toBe('?x=1');
  });

  it('sends the buyer token as Bearer and never a buyerId in the body', async () => {
    auth.setBuyerToken('signed123');
    const fetch = stubFetch(200, { orderId: 'o1', paymentId: 'p', confirmationUrl: 'https://yoomoney.ru/x' });
    await httpApi.checkout({ shopId: 's1', items: [{ productId: 'p1', qty: 2 }], returnUrl: 'https://x/s/hvost' });
    const [, init] = fetch.mock.calls[0];
    expect(init.headers.Authorization).toBe('Bearer signed123');
    expect(JSON.parse(init.body)).not.toHaveProperty('buyerId');
  });

  it('sends the shop admin key on cabinet routes', async () => {
    auth.setAdminToken('s1', 'adm');
    const fetch = stubFetch();
    await httpApi.getDashboard('s1');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer adm');
  });
});

describe('demo fallback', () => {
  it('rethrows 429 with Retry-After instead of switching to offline data', async () => {
    stubFetch(429, { error: 'Слишком часто' }, { 'Retry-After': '42' });
    const err = await withDemoFallback((a) => a.demoSimulate({ action: 'advance', days: 7 })).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.retryAfter).toBe(42);
  });

  it('falls back to the built-in scenario when the server is down', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const r = await withDemoFallback((a) => a.demoTimeline());
    expect(r.offline).toBe(true);
    expect(r.data.events.length).toBeGreaterThan(0);
  });
});
