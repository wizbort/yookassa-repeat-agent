// YooKassa hackathon MCP client. Stateless JSON-RPC over HTTP POST.
// Money is integer kopecks at this API surface; "1234.00" strings only on the wire.

export type Kopecks = number;

export class YooKassaError extends Error {
  constructor(
    message: string,
    readonly details: { tool?: string; code?: number; httpStatus?: number } = {},
  ) {
    super(message);
    this.name = 'YooKassaError';
  }
}

// ---------- money ----------

export function toAmountValue(kopecks: Kopecks): string {
  if (!Number.isSafeInteger(kopecks) || kopecks < 0) {
    throw new YooKassaError(`amount must be a non-negative integer of kopecks, got ${kopecks}`);
  }
  return `${Math.floor(kopecks / 100)}.${String(kopecks % 100).padStart(2, '0')}`;
}

export function fromAmountValue(value: string): Kopecks {
  return Math.round(Number(value) * 100);
}

const money = (k: Kopecks) => ({ value: toAmountValue(k), currency: 'RUB' });
type WireAmount = { value: string; currency: string };

// ---------- receipt (54-FZ) ----------

export type Customer = { email: string } | { phone: string };

export interface ReceiptItem {
  description: string;
  amount: WireAmount; // price per unit
  quantity: number;
  vat_code: number;
  measure: 'piece';
  payment_subject: string;
  payment_mode: string;
}

export interface Receipt {
  customer: Customer;
  items: ReceiptItem[];
  tax_system_code: number;
  internet: true;
}

export interface BuildReceiptInput {
  taxSystemCode: number;
  vatCode: number;
  customer: Customer;
  items: { title: string; price: Kopecks; qty: number }[];
  paymentSubject?: string;
  paymentMode?: string;
}

export function buildReceipt(input: BuildReceiptInput): Receipt {
  const { paymentSubject = 'commodity', paymentMode = 'full_payment' } = input;
  const c = input.customer as { email?: string; phone?: string } | undefined;
  if (!c?.email?.trim() && !c?.phone?.trim()) {
    throw new YooKassaError('receipt customer needs a non-empty email or phone (54-FZ receipt is sent to it)');
  }
  if (!input.items.length) throw new YooKassaError('receipt needs at least one item');
  return {
    customer: input.customer,
    items: input.items.map((i) => ({
      description: i.title.slice(0, 128),
      amount: money(i.price),
      quantity: i.qty,
      vat_code: input.vatCode,
      measure: 'piece',
      payment_subject: paymentSubject,
      payment_mode: paymentMode,
    })),
    tax_system_code: input.taxSystemCode,
    internet: true,
  };
}

/** Sum of price × qty over receipt items, in kopecks. Must equal the payment/refund amount. */
export function receiptTotal(receipt: Receipt): Kopecks {
  return receipt.items.reduce((s, i) => s + Math.round(fromAmountValue(i.amount.value) * i.quantity), 0);
}

// ---------- domain shapes returned by the client ----------

export interface Payment {
  id: string;
  status: string; // pending | waiting_for_capture | succeeded | canceled
  amount: Kopecks;
  description?: string;
  createdAt: string;
  confirmationUrl?: string;
  paymentMethod?: string;
  paymentMethodId?: string;
}

export interface Invoice {
  id: string;
  status: string;
  amount: Kopecks;
  url?: string;
  expiresAt?: string;
  payment?: { id: string; status: string };
}

export interface Refund {
  id: string;
  paymentId: string;
  status: string;
  amount: Kopecks;
  createdAt: string;
}

export interface FiscalReceipt {
  id: string;
  type: string; // payment | refund
  status: string; // pending | succeeded | canceled
  paymentId?: string;
  refundId?: string;
  registeredAt?: string;
  taxSystemCode?: number;
  fiscalDocumentNumber?: string;
  fiscalStorageNumber?: string;
  fiscalAttribute?: string;
  items: {
    description: string;
    price: Kopecks;
    quantity: number;
    vatCode: number;
    paymentSubject?: string;
    paymentMode?: string;
  }[];
}

export interface Page<T> {
  items: T[];
  nextCursor?: string;
}

export interface ListFilter {
  createdAtGte?: string;
  createdAtLte?: string;
  cursor?: string;
  limit?: number;
  status?: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const mapPayment = (p: any): Payment => ({
  id: p.id,
  status: p.status,
  amount: fromAmountValue(p.amount.value),
  description: p.description,
  createdAt: p.created_at,
  confirmationUrl: p.confirmation_url,
  paymentMethod: p.payment_method,
  paymentMethodId: p.payment_method_id,
});

const mapInvoice = (i: any): Invoice => ({
  id: i.id,
  status: i.status,
  amount: fromAmountValue(i.amount.value),
  url: i.url,
  expiresAt: i.expires_at,
  payment: i.payment_details,
});

const mapRefund = (r: any): Refund => ({
  id: r.id,
  paymentId: r.payment_id,
  status: r.status,
  amount: fromAmountValue(r.amount.value),
  createdAt: r.created_at,
});

const mapReceipt = (r: any): FiscalReceipt => ({
  id: r.id,
  type: r.type,
  status: r.status,
  paymentId: r.payment_id,
  refundId: r.refund_id,
  registeredAt: r.registered_at,
  taxSystemCode: r.tax_system_code,
  fiscalDocumentNumber: r.fiscal_document_number,
  fiscalStorageNumber: r.fiscal_storage_number,
  fiscalAttribute: r.fiscal_attribute,
  items: (r.items ?? []).map((i: any) => ({
    description: i.description,
    price: fromAmountValue(i.amount.value),
    quantity: i.quantity,
    vatCode: i.vat_code,
    paymentSubject: i.payment_subject,
    paymentMode: i.payment_mode,
  })),
});

const page = <T>(raw: any, map: (x: any) => T): Page<T> => ({
  items: (raw.items ?? []).map(map),
  nextCursor: raw.next_cursor || undefined,
});

/** camelCase filter → snake_case MCP args, dropping undefined. */
const snakeArgs = (o: object): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(o)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), v]),
  );

// ---------- transport ----------

export interface ClientOptions {
  url: string;
  token: string;
  fetchImpl?: typeof fetch;
}

export function createYooKassaClient({ url, token, fetchImpl = fetch }: ClientOptions) {
  if (!url || !token) throw new YooKassaError('YooKassa MCP url and token are required');
  let seq = 0;

  async function post(body: string): Promise<Response> {
    return fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body,
    });
  }

  async function call(tool: string, args: Record<string, unknown>): Promise<any> {
    const body = JSON.stringify({ jsonrpc: '2.0', id: ++seq, method: 'tools/call', params: { name: tool, arguments: args } });
    const isRead = tool.startsWith('get_');
    let res: Response;
    try {
      res = await post(body);
    } catch (e: any) {
      // Retry once on network errors, reads only: MCP create_* has no idempotency key,
      // so a write is never retried here — reconcile with findPaymentByChargeRef instead.
      if (!isRead) {
        throw new YooKassaError(`${tool}: network error, request may have reached YooKassa — reconcile before retrying: ${e?.message}`, { tool });
      }
      try {
        res = await post(body);
      } catch (e2: any) {
        throw new YooKassaError(`${tool}: network error: ${e2?.message}`, { tool });
      }
    }

    const text = await res.text();
    if (!res.ok) throw new YooKassaError(`${tool}: HTTP ${res.status}: ${text.slice(0, 500)}`, { tool, httpStatus: res.status });

    // Plain JSON per probe; tolerate an SSE frame since we advertise text/event-stream.
    const json = text.trimStart().startsWith('{') ? text : (text.match(/^data:(.*)$/gm)?.pop()?.slice(5) ?? '');
    let msg: any;
    try {
      msg = JSON.parse(json);
    } catch {
      throw new YooKassaError(`${tool}: unparseable response: ${text.slice(0, 200)}`, { tool });
    }
    if (msg.error) throw new YooKassaError(msg.error.message ?? 'JSON-RPC error', { tool, code: msg.error.code });

    const result = msg.result ?? {};
    const textContent = (result.content ?? []).map((c: any) => c.text ?? '').join('\n');
    // MCP tool errors are instructions from YooKassa — keep the server message verbatim.
    if (result.isError) throw new YooKassaError(textContent || `${tool} failed`, { tool });
    if (result.structuredContent) return result.structuredContent;
    try {
      return JSON.parse(textContent);
    } catch {
      throw new YooKassaError(`${tool}: no structured content: ${textContent.slice(0, 200)}`, { tool });
    }
  }

  return {
    async createPayment(p: {
      amount: Kopecks;
      description: string;
      receipt: Receipt;
      savePaymentMethod?: 'required' | 'optional';
      paymentMethodId?: string;
    }): Promise<Payment> {
      return mapPayment(
        await call('create_payment', {
          amount: money(p.amount),
          description: p.description,
          receipt: p.receipt,
          ...(p.savePaymentMethod && { save_payment_method: p.savePaymentMethod }),
          ...(p.paymentMethodId && { payment_method_id: p.paymentMethodId }),
        }),
      );
    },

    async getPayment(id: string): Promise<Payment> {
      return mapPayment(await call('get_payment', { id }));
    },

    async getPayments(filter: ListFilter & { paymentMethod?: string } = {}): Promise<Page<Payment>> {
      return page(await call('get_payments', snakeArgs(filter)), mapPayment);
    },

    async createInvoice(p: {
      amount: Kopecks;
      cart: { description: string; price: Kopecks; quantity: number }[];
      description?: string;
      expiresAt: Date | string;
      receipt: Receipt;
    }): Promise<Invoice> {
      return mapInvoice(
        await call('create_invoice', {
          amount: money(p.amount),
          ...(p.description && { description: p.description }),
          cart: p.cart.map((c) => ({ description: c.description, price: money(c.price), quantity: c.quantity })),
          expires_at: p.expiresAt instanceof Date ? p.expiresAt.toISOString() : p.expiresAt,
          receipt: p.receipt,
        }),
      );
    },

    async getInvoice(id: string): Promise<Invoice> {
      return mapInvoice(await call('get_invoice', { id }));
    },

    async createRefund(p: { paymentId: string; amount: Kopecks; description?: string; receipt: Receipt }): Promise<Refund> {
      return mapRefund(
        await call('create_refund', {
          payment_id: p.paymentId,
          amount: money(p.amount),
          ...(p.description && { description: p.description }),
          receipt: p.receipt,
        }),
      );
    },

    async getRefund(id: string): Promise<Refund> {
      return mapRefund(await call('get_refund', { id }));
    },

    async getRefunds(filter: ListFilter & { paymentId?: string } = {}): Promise<Page<Refund>> {
      return page(await call('get_refunds', snakeArgs(filter)), mapRefund);
    },

    async getReceipts(filter: ListFilter & { paymentId?: string; refundId?: string } = {}): Promise<Page<FiscalReceipt>> {
      return page(await call('get_receipts', snakeArgs(filter)), mapReceipt);
    },
  };
}

export type YooKassaClient = ReturnType<typeof createYooKassaClient>;

/** Checks a shop's MCP token: one cheap read. Throws YooKassaError (e.g. HTTP 401) if it is invalid. */
export async function validateToken(client: Pick<YooKassaClient, 'getPayments'>): Promise<void> {
  await client.getPayments({ limit: 1 });
}

/**
 * Crash reconciliation for create_payment (no idempotency key in MCP): pages get_payments from
 * createdAtGte and returns the payment whose description contains chargeRef, or null if none.
 */
export async function findPaymentByChargeRef(
  client: Pick<YooKassaClient, 'getPayments'>,
  chargeRef: string,
  createdAtGte: Date | string,
): Promise<Payment | null> {
  if (!chargeRef) throw new YooKassaError('chargeRef is required');
  const from = createdAtGte instanceof Date ? createdAtGte.toISOString() : createdAtGte;
  let cursor: string | undefined;
  do {
    const page = await client.getPayments({ createdAtGte: from, limit: 100, cursor });
    const hit = page.items.find((p) => p.description?.includes(chargeRef));
    if (hit) return hit;
    cursor = page.nextCursor;
  } while (cursor);
  return null;
}

/** Polls get_receipts until the receipt is registered (succeeded) or canceled. */
export async function waitForReceipt(
  client: Pick<YooKassaClient, 'getReceipts'>,
  target: { paymentId: string } | { refundId: string },
  { timeoutMs = 60_000, intervalMs = 3_000 }: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<FiscalReceipt> {
  const deadline = Date.now() + timeoutMs;
  let last: FiscalReceipt | undefined;
  for (;;) {
    const { items } = await client.getReceipts(target);
    last = 'refundId' in target ? items.find((r) => r.refundId === target.refundId) : items.find((r) => r.type === 'payment');
    if (last && (last.status === 'succeeded' || last.status === 'canceled')) return last;
    if (Date.now() + intervalMs > deadline) {
      throw new YooKassaError(`receipt not final after ${timeoutMs} ms (last status: ${last?.status ?? 'none'})`);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
