// Integration layer: the server talks to packages/core, packages/yookassa and packages/ai
// only through these interfaces. Real packages are wired when built; otherwise the
// in-memory stubs in ./stubs keep the server and the offline demo working.
import type {
  ChargeDecision,
  ConsumptionEstimate,
  Kopecks,
  LineItem,
  OrderStatus,
  PackSize,
  ReminderAction,
  BuyerContact,
} from '@regulyar/core';
import * as coreStub from './stubs/core.ts';
import { createStubYooKassa, buildStubReceipt } from './stubs/yookassa.ts';
import { stubAi } from './stubs/ai.ts';

export interface HistoryPoint {
  at: string;
  /** qty × pack size (pack units), so 2 packs at once = 2× */
  units: number;
}

export interface CorePort {
  estimateConsumption(i: {
    buyerId: string;
    productKey: string;
    history: HistoryPoint[];
    prev?: ConsumptionEstimate | null;
    typicalUnitsPerDay?: number | null;
    now: string;
  }): ConsumptionEstimate | null;
  planNextOrder(i: { estimate: ConsumptionEstimate; lastPurchaseAt: string; lastUnits: number; bufferDays?: number }): {
    nextOrderAt: string;
    runOutAt: string;
    intervalDays: number;
  };
  shouldOfferMandate(i: { purchasesOfKey: number; hasMandate: boolean; typicalUnitsPerDay?: number | null }): boolean;
  buildOffer(i: { estimate: ConsumptionEstimate; items: LineItem[]; lastPurchaseAt: string; lastUnits: number }): {
    budgetPerOrder: Kopecks;
    budgetPerMonth: Kopecks;
    nextOrderAt: string;
    intervalDays: number;
  };
  applyReminderAction(i: {
    estimate: ConsumptionEstimate;
    action: ReminderAction;
    scheduledFor: string;
    intervalDays: number;
    now: string;
  }): { estimate: ConsumptionEstimate; scheduledFor: string | null; intervalDays: number };
  decideCharge(i: {
    total: Kopecks;
    budgetPerOrder: Kopecks;
    budgetPerMonth: Kopecks;
    monthToDate: Kopecks;
    hasSavedMethod: boolean;
    hasNewItem: boolean;
  }): ChargeDecision;
  recalcAfterSubstitution(i: {
    estimate: ConsumptionEstimate;
    oldPack: PackSize | null;
    newPack: PackSize | null;
    qty: number;
    from: string;
  }): { nextOrderAt: string; intervalDays: number };
  forecastDemand(i: {
    lines: { productId: string; title: string; qty: number; price: Kopecks; at: string }[];
    from: string;
    days: number;
  }): { byProduct: { productId: string; title: string; qty: number; revenue: Kopecks }[]; revenue: Kopecks };
  transition(from: OrderStatus, event: OrderEvent): OrderStatus;
}

export type OrderEvent =
  | 'remind'
  | 'confirm'
  | 'stock_ok'
  | 'stock_fail'
  | 'pay_ok'
  | 'pay_fail'
  | 'invoice'
  | 'skip'
  | 'cancel'
  | 'refund'
  | 'ship'
  | 'deliver'
  | 'reschedule';

export type PaymentStatus = 'pending' | 'waiting_for_capture' | 'succeeded' | 'canceled';

export interface PaymentInfo {
  id: string;
  status: PaymentStatus;
  confirmationUrl?: string | null;
  paymentMethodId?: string | null;
  cancellationReason?: string | null;
}
export interface InvoiceInfo {
  id: string;
  status: 'pending' | 'succeeded' | 'canceled' | string;
  url: string | null;
  paymentId?: string | null;
}
export interface ReceiptInfo {
  id: string;
  type: string;
  status: 'pending' | 'succeeded' | 'canceled';
  paymentId?: string | null;
  refundId?: string | null;
}

export interface YooKassaClient {
  createPayment(i: {
    amount: Kopecks;
    description: string;
    receipt: unknown;
    savePaymentMethod?: boolean;
    paymentMethodId?: string;
    returnUrl?: string;
  }): Promise<PaymentInfo>;
  getPayment(id: string): Promise<PaymentInfo>;
  createInvoice(i: { amount: Kopecks; description: string; receipt: unknown; returnUrl?: string }): Promise<InvoiceInfo>;
  getInvoice(id: string): Promise<InvoiceInfo>;
  createRefund(i: { paymentId: string; amount: Kopecks; description: string; receipt: unknown }): Promise<{
    id: string;
    status: string;
  }>;
  getReceipts(i: { paymentId?: string; refundId?: string }): Promise<ReceiptInfo[]>;
}

export interface ReceiptInput {
  contact: BuyerContact;
  items: { title: string; qty: number; price: Kopecks }[];
  taxSystemCode: number;
  vatCode: number;
}

export interface YooKassaPort {
  client(token: string | null): YooKassaClient;
  buildReceipt(i: ReceiptInput): unknown;
  live: boolean;
}

export type AiOut<T> = Promise<{ result: T; source: 'llm' | 'fallback' }>;
export type ReplyIntent = ReminderAction | 'refund' | 'other';
export interface CatalogRow {
  sku: string;
  title: string;
  normalizedKey: string;
  packSize: PackSize | null;
  price: Kopecks;
  category: string;
  description: string;
  inStock: boolean;
}
export interface AiPort {
  normalizeProducts(titles: string[]): AiOut<{ key: string; titles: string[]; packSize: PackSize | null }[]>;
  classifyPurchase(history: { title: string; at: string; qty: number }[]): AiOut<'regular' | 'one_off' | 'gift'>;
  parseReply(text: string, context: { items: string[]; scheduledFor?: string }): AiOut<{
    intent: ReplyIntent;
    args?: Record<string, unknown>;
  }>;
  explainOffer(i: { title: string; intervalDays: number; basedOn: number; budgetPerOrder: Kopecks; budgetPerMonth: Kopecks }): AiOut<string>;
  cleanCatalog(rows: Record<string, string>[]): AiOut<CatalogRow[]>;
  suggestSubstitute(
    product: { id: string; title: string; packSize: PackSize | null; normalizedKey: string },
    catalog: { id: string; title: string; packSize: PackSize | null; normalizedKey: string; inStock: boolean; price: Kopecks }[],
  ): AiOut<{ productId: string; reason: string } | null>;
}

export interface Ports {
  core: CorePort;
  yookassa: YooKassaPort;
  ai: AiPort;
  /** which implementation each port uses, for /api/health and the demo page */
  sources: Record<'core' | 'yookassa' | 'ai', 'package' | 'stub'>;
}

export function stubPorts(): Ports {
  return {
    core: coreStub,
    yookassa: { client: () => createStubYooKassa(), buildReceipt: buildStubReceipt, live: false },
    ai: stubAi,
    sources: { core: 'stub', yookassa: 'stub', ai: 'stub' },
  };
}

async function tryImport(name: string): Promise<Record<string, any> | null> {
  try {
    return await import(name);
  } catch {
    return null;
  }
}

/**
 * Wires the real packages where they export the expected functions.
 * Each real function falls back to the stub if it throws, so a contract drift
 * degrades the demo instead of breaking it (and is logged).
 */
export async function loadPorts(env: NodeJS.ProcessEnv, log: (msg: string) => void = console.warn): Promise<Ports> {
  const ports = stubPorts();
  const guard = <F extends (...a: any[]) => any>(name: string, real: F, stub: F): F =>
    ((...args: any[]) => {
      try {
        const r = real(...args);
        if (r instanceof Promise) return r.catch((e) => (log(`${name} failed, using stub: ${e}`), stub(...args)));
        return r ?? stub(...args);
      } catch (e) {
        log(`${name} failed, using stub: ${e}`);
        return stub(...args);
      }
    }) as F;

  const core = await tryImport('@regulyar/core');
  if (core && typeof core.planNextOrder === 'function') {
    const c = { ...coreStub } as Record<string, any>;
    for (const k of Object.keys(coreStub)) if (typeof core[k] === 'function') c[k] = guard(`core.${k}`, core[k], (coreStub as any)[k]);
    ports.core = c as CorePort;
    ports.sources.core = 'package';
  }

  const ai = await tryImport('@regulyar/ai');
  if (ai && typeof ai.createAi === 'function') {
    const real = ai.createAi({ baseUrl: env.LLM_BASE_URL, apiKey: env.LLM_API_KEY, model: env.LLM_MODEL });
    const a = { ...stubAi } as Record<string, any>;
    for (const k of Object.keys(stubAi)) if (typeof real[k] === 'function') a[k] = guard(`ai.${k}`, real[k].bind(real), (stubAi as any)[k]);
    ports.ai = a as AiPort;
    ports.sources.ai = 'package';
  }

  const yk = await tryImport('@regulyar/yookassa');
  if (yk && typeof yk.createYooKassaClient === 'function') {
    const url = env.YOOKASSA_MCP_URL || 'https://mcp.yookassa.ru/hackathon';
    // No token anywhere → stay offline with the stub (demo mode).
    ports.yookassa = {
      live: true,
      client: (token) => (token ? yk.createYooKassaClient({ url, token }) : createStubYooKassa()),
      buildReceipt: typeof yk.buildReceipt === 'function' ? guard('yookassa.buildReceipt', yk.buildReceipt, buildStubReceipt) : buildStubReceipt,
    };
    ports.sources.yookassa = 'package';
  }
  return ports;
}
