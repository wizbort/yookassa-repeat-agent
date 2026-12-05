import { describe, expect, it, vi } from 'vitest';
import {
  buildReceipt,
  createYooKassaClient,
  findPaymentByChargeRef,
  receiptTotal,
  validateToken,
  toAmountValue,
  waitForReceipt,
  YooKassaError,
} from '../src/index.js';

const URL_ = 'https://mcp.example/hackathon';
const TOKEN = 'secret-token-xyz';
const PID = '32a60521-000f-5001-8000-1fd259a27e69';
const MID = '32a604f2-000f-5001-a000-16f97a69e209';
const RID = '32a70000-0015-5000-8000-000000000001';
const INV = 'in-e5d5b1b6-0000-5000-8000-000000000001';

const ok = (structuredContent: unknown) =>
  new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], isError: false, structuredContent } }));

function mockFetch(...responses: (Response | Error)[]) {
  const fn = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const r = responses.shift();
    if (!r) throw new Error('no more mocked responses');
    if (r instanceof Error) throw r;
    return r;
  });
  return fn;
}

const sent = (fn: ReturnType<typeof mockFetch>, i = 0) => JSON.parse(fn.mock.calls[i][1]!.body as string);

const receipt = buildReceipt({
  taxSystemCode: 1,
  vatCode: 1,
  customer: { email: 'buyer@example.com' },
  items: [
    { title: 'Корм для кошек 2 кг', price: 149500, qty: 2 },
    { title: 'Наполнитель', price: 49000, qty: 1 },
  ],
});

const wirePayment = {
  id: PID,
  status: 'succeeded',
  amount: { value: '3480.00', currency: 'RUB' },
  description: 'Повтор',
  payment_method_id: MID,
  created_at: '2026-12-05T11:11:29.639Z',
};

describe('money', () => {
  it('formats kopecks as wire strings', () => {
    expect(toAmountValue(0)).toBe('0.00');
    expect(toAmountValue(5)).toBe('0.05');
    expect(toAmountValue(299000)).toBe('2990.00');
    expect(toAmountValue(100105)).toBe('1001.05');
    expect(() => toAmountValue(10.5)).toThrow(YooKassaError);
    expect(() => toAmountValue(-1)).toThrow(YooKassaError);
  });
});

describe('buildReceipt', () => {
  it('matches the hackathon receipt schema', () => {
    expect(receipt).toEqual({
      customer: { email: 'buyer@example.com' },
      tax_system_code: 1,
      internet: true,
      items: [
        { description: 'Корм для кошек 2 кг', amount: { value: '1495.00', currency: 'RUB' }, quantity: 2, vat_code: 1, measure: 'piece', payment_subject: 'commodity', payment_mode: 'full_payment' },
        { description: 'Наполнитель', amount: { value: '490.00', currency: 'RUB' }, quantity: 1, vat_code: 1, measure: 'piece', payment_subject: 'commodity', payment_mode: 'full_payment' },
      ],
    });
    expect(receiptTotal(receipt)).toBe(348000);
  });

  it('rejects an empty contact and empty items', () => {
    const base = { taxSystemCode: 1, vatCode: 1, items: [{ title: 'x', price: 100, qty: 1 }] };
    expect(() => buildReceipt({ ...base, customer: { email: '' } })).toThrow(/email or phone/);
    expect(() => buildReceipt({ ...base, customer: { phone: '  ' } })).toThrow(/email or phone/);
    expect(() => buildReceipt({ ...base, customer: {} as any })).toThrow(YooKassaError);
    expect(() => buildReceipt({ ...base, customer: { phone: '79001234567' }, items: [] })).toThrow(/item/);
  });
});

describe('validateToken / findPaymentByChargeRef', () => {
  it('validateToken reads one payment and surfaces 401', async () => {
    const f = mockFetch(ok({ items: [] }), new Response('Unauthorized', { status: 401 }));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    await validateToken(c);
    expect(sent(f).params).toEqual({ name: 'get_payments', arguments: { limit: 1 } });
    await expect(validateToken(c)).rejects.toMatchObject({ details: { httpStatus: 401 } });
  });

  it('pages get_payments and matches chargeRef in description', async () => {
    const f = mockFetch(
      ok({ items: [{ ...wirePayment, id: 'a'.repeat(36), description: 'Заказ R-o1-1' }], next_cursor: 'c2' }),
      ok({ items: [{ ...wirePayment, description: 'Хвост и Миска: заказ R-o2-1' }] }),
      ok({ items: [] }),
    );
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    const hit = await findPaymentByChargeRef(c, 'R-o2-1', new Date('2026-12-06T00:00:00Z'));
    expect(hit?.id).toBe(PID);
    expect(sent(f).params.arguments).toEqual({ created_at_gte: '2026-12-06T00:00:00.000Z', limit: 100 });
    expect(sent(f, 1).params.arguments.cursor).toBe('c2');
    expect(await findPaymentByChargeRef(c, 'R-missing-1', '2026-12-06T00:00:00Z')).toBeNull();
  });
});

describe('client', () => {
  it('createPayment sends wire amounts, receipt, save flag and auth header', async () => {
    const f = mockFetch(ok({ ...wirePayment, status: 'pending', confirmation_url: 'https://yoomoney.ru/checkout/x' }));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    const p = await c.createPayment({ amount: 348000, description: 'Первый заказ', receipt, savePaymentMethod: 'required' });
    expect(p).toMatchObject({ id: PID, status: 'pending', amount: 348000, confirmationUrl: 'https://yoomoney.ru/checkout/x', paymentMethodId: MID });
    const body = sent(f);
    expect(body).toMatchObject({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'create_payment' } });
    expect(body.params.arguments).toEqual({ amount: { value: '3480.00', currency: 'RUB' }, description: 'Первый заказ', receipt, save_payment_method: 'required' });
    const headers = f.mock.calls[0][1]!.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(headers.Accept).toBe('application/json, text/event-stream');
  });

  it('createPayment by saved method', async () => {
    const f = mockFetch(ok(wirePayment));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    await c.createPayment({ amount: 348000, description: 'Повтор', receipt, paymentMethodId: MID });
    expect(sent(f).params.arguments.payment_method_id).toBe(MID);
    expect(sent(f).params.arguments.save_payment_method).toBeUndefined();
  });

  it('getPayment and getPayments', async () => {
    const f = mockFetch(ok(wirePayment), ok({ items: [wirePayment], next_cursor: 'abc' }));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    expect(await c.getPayment(PID)).toMatchObject({ id: PID, amount: 348000, createdAt: wirePayment.created_at });
    expect(sent(f).params).toEqual({ name: 'get_payment', arguments: { id: PID } });
    const list = await c.getPayments({ limit: 10, createdAtGte: '2026-12-01T00:00:00Z', status: undefined });
    expect(list.items[0].paymentMethodId).toBe(MID);
    expect(list.nextCursor).toBe('abc');
    expect(sent(f, 1).params.arguments).toEqual({ limit: 10, created_at_gte: '2026-12-01T00:00:00Z' });
  });

  it('createInvoice and getInvoice', async () => {
    const wireInvoice = { id: INV, status: 'pending', amount: { value: '3480.00', currency: 'RUB' }, url: 'https://yookassa.ru/my/i/x', expires_at: '2026-12-08T00:00:00.000Z' };
    const f = mockFetch(ok(wireInvoice), ok({ ...wireInvoice, status: 'succeeded', payment_details: { id: PID, status: 'succeeded' } }));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    const inv = await c.createInvoice({
      amount: 348000,
      description: 'Заказ сверх бюджета',
      cart: [{ description: 'Корм', price: 149500, quantity: 2 }, { description: 'Наполнитель', price: 49000, quantity: 1 }],
      expiresAt: new Date('2026-12-08T00:00:00Z'),
      receipt,
    });
    expect(inv).toMatchObject({ id: INV, amount: 348000, url: wireInvoice.url });
    expect(sent(f).params.arguments).toMatchObject({
      amount: { value: '3480.00', currency: 'RUB' },
      description: 'Заказ сверх бюджета',
      cart: [{ description: 'Корм', price: { value: '1495.00', currency: 'RUB' }, quantity: 2 }, { description: 'Наполнитель', price: { value: '490.00', currency: 'RUB' }, quantity: 1 }],
      expires_at: '2026-12-08T00:00:00.000Z',
    });
    expect((await c.getInvoice(INV)).payment).toEqual({ id: PID, status: 'succeeded' });
  });

  it('createRefund, getRefund, getRefunds', async () => {
    const wireRefund = { id: RID, payment_id: PID, status: 'succeeded', amount: { value: '490.00', currency: 'RUB' }, created_at: '2026-12-05T12:00:00Z' };
    const f = mockFetch(ok(wireRefund), ok(wireRefund), ok({ items: [wireRefund] }));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    const refundReceipt = buildReceipt({ taxSystemCode: 1, vatCode: 1, customer: { phone: '79001234567' }, items: [{ title: 'Наполнитель', price: 49000, qty: 1 }] });
    expect(await c.createRefund({ paymentId: PID, amount: 49000, description: 'Недовоз', receipt: refundReceipt })).toEqual({
      id: RID, paymentId: PID, status: 'succeeded', amount: 49000, createdAt: '2026-12-05T12:00:00Z',
    });
    expect(sent(f).params.arguments).toEqual({ payment_id: PID, amount: { value: '490.00', currency: 'RUB' }, description: 'Недовоз', receipt: refundReceipt });
    expect((await c.getRefund(RID)).id).toBe(RID);
    expect((await c.getRefunds({ paymentId: PID })).items).toHaveLength(1);
    expect(sent(f, 2).params.arguments).toEqual({ payment_id: PID });
  });

  it('getReceipts maps items to kopecks', async () => {
    const f = mockFetch(ok({ items: [{ id: 'ra-1', type: 'payment', payment_id: PID, status: 'succeeded', registered_at: 'x', tax_system_code: 1, items: [{ description: 'Корм', amount: { value: '2990.00', currency: 'RUB' }, quantity: 1, vat_code: 1, payment_subject: 'commodity', payment_mode: 'full_payment' }] }] }));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    const { items } = await c.getReceipts({ paymentId: PID });
    expect(items[0]).toMatchObject({ id: 'ra-1', paymentId: PID, status: 'succeeded', items: [{ description: 'Корм', price: 299000, quantity: 1, vatCode: 1 }] });
    expect(sent(f).params.arguments).toEqual({ payment_id: PID });
  });

  it('falls back to text content when structuredContent is absent', async () => {
    const f = mockFetch(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(wirePayment) }] } })));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    expect((await c.getPayment(PID)).amount).toBe(348000);
  });

  it('parses an SSE-framed response', async () => {
    const msg = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { structuredContent: wirePayment } });
    const f = mockFetch(new Response(`event: message\ndata: ${msg}\n\n`, { headers: { 'content-type': 'text/event-stream' } }));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    expect((await c.getPayment(PID)).id).toBe(PID);
  });
});

describe('errors', () => {
  it('maps isError to YooKassaError with the server message verbatim', async () => {
    const serverMsg = 'Tool (get_payment) input validation failed: [/id: must be at least 36 characters long]';
    const f = mockFetch(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: serverMsg }], isError: true } })));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    const err = await c.getPayment('bad').catch((e) => e);
    expect(err).toBeInstanceOf(YooKassaError);
    expect(err.message).toBe(serverMsg);
    expect(err.details.tool).toBe('get_payment');
  });

  it('maps JSON-RPC errors', async () => {
    const f = mockFetch(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Unknown tool' } })));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    await expect(c.getPayments()).rejects.toMatchObject({ name: 'YooKassaError', message: 'Unknown tool', details: { code: -32602 } });
  });

  it('maps HTTP errors and never leaks the token', async () => {
    const f = mockFetch(new Response('Unauthorized', { status: 401 }));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    const err = await c.getPayments().catch((e) => e);
    expect(err.details.httpStatus).toBe(401);
    expect(String(err.message) + JSON.stringify(err)).not.toContain(TOKEN);
  });

  it('retries reads once on network errors', async () => {
    const f = mockFetch(new TypeError('fetch failed'), ok(wirePayment));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    expect((await c.getPayment(PID)).id).toBe(PID);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('gives up after the second network error', async () => {
    const f = mockFetch(new TypeError('fetch failed'), new TypeError('fetch failed'), ok(wirePayment));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    await expect(c.getPayment(PID)).rejects.toBeInstanceOf(YooKassaError);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['ECONNRESET', (c: any) => c.createPayment({ amount: 348000, description: 'x', receipt, paymentMethodId: MID })],
    ['ECONNREFUSED', (c: any) => c.createRefund({ paymentId: PID, amount: 100, receipt })],
  ])('never retries a write on network error (%s)', async (code, run) => {
    const f = mockFetch(new TypeError('fetch failed', { cause: { code } }), ok(wirePayment));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    await expect(run(c)).rejects.toThrow(/may have reached YooKassa/);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('does not retry tool errors', async () => {
    const f = mockFetch(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'boom' }], isError: true } })), ok(wirePayment));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    await expect(c.getPayment(PID)).rejects.toThrow('boom');
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('waitForReceipt', () => {
  const r = (status: string, extra = {}) => ({ id: 'ra-1', type: 'payment', status, items: [], ...extra });

  it('polls until the payment receipt is final', async () => {
    const f = mockFetch(ok({ items: [] }), ok({ items: [r('pending')] }), ok({ items: [r('succeeded')] }));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    const got = await waitForReceipt(c, { paymentId: PID }, { timeoutMs: 1000, intervalMs: 1 });
    expect(got.status).toBe('succeeded');
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('picks the receipt of the given refund', async () => {
    const f = mockFetch(ok({ items: [r('succeeded', { type: 'refund', refund_id: 'other' }), r('canceled', { type: 'refund', refund_id: RID })] }));
    const c = createYooKassaClient({ url: URL_, token: TOKEN, fetchImpl: f as typeof fetch });
    expect((await waitForReceipt(c, { refundId: RID }, { intervalMs: 1 })).status).toBe('canceled');
  });

  it('times out with the last status', async () => {
    const client = { getReceipts: vi.fn(async () => ({ items: [{ ...r('pending'), items: [] }] })) };
    await expect(waitForReceipt(client, { paymentId: PID }, { timeoutMs: 20, intervalMs: 5 })).rejects.toThrow(/last status: pending/);
  });
});
