// Typed client for the Регуляр API (ARCHITECTURE.md → API). Money is integer kopecks.
// VITE_API_URL — API origin ('' = same origin). VITE_MOCK=1 — in-memory demo data, no server.
import type {
  Buyer,
  BuyerContact,
  EventLog,
  Id,
  IsoDate,
  Kopecks,
  Mandate,
  Order,
  PackSize,
  Product,
  Shop,
  ShopCategory,
} from '@regulyar/core';

export type { Buyer, EventLog, Id, IsoDate, Kopecks, Mandate, Order, PackSize, Product, Shop, ShopCategory };

/** Shop as the API returns it: the YooKassa token never leaves the server. */
export type ShopPublic = Omit<Shop, 'mcpToken'> & { inviteUrl: string };

/** One row of the merchant's price list as parsed from CSV/XLSX (header → cell). */
export type RawRow = Record<string, string | number | null>;

export interface CatalogWarning {
  row: number; // 1-based row of the uploaded file
  message: string;
}

export interface CatalogResult {
  products: Product[];
  warnings: CatalogWarning[];
}

export interface CreateShopInput {
  name: string;
  category: ShopCategory;
  token: string;
  priceList?: RawRow[];
}

export interface CreateShopResult {
  shop: ShopPublic;
  inviteUrl: string;
  catalog?: CatalogResult;
}

export interface JoinInput {
  name: string;
  contact: BuyerContact;
  /** Telegram WebApp initData, server validates it when present. */
  telegramInitData?: string;
}

export interface JoinResult {
  buyer: Buyer;
  shop: ShopPublic;
}

export interface CheckoutInput {
  shopId: Id;
  buyerId: Id;
  items: { productId: Id; qty: number }[];
  returnUrl: string;
}

export interface CheckoutResult {
  orderId: Id;
  paymentId: string;
  /** YooKassa confirmation page: the buyer pays there and the method is saved. */
  confirmationUrl: string;
}

export type OrderAction = 'confirm' | 'earlier' | 'postpone' | 'skip' | 'cancel';

export interface OrderActionResult {
  order: Order;
  mandate?: MandateView;
  /** What the agent did, in Russian, to show to the buyer. */
  message: string;
}

export interface MandateItemView {
  productId: Id;
  title: string;
  qty: number;
  price: Kopecks;
  packSize: PackSize | null;
}

export interface MandateView extends Omit<Mandate, 'items'> {
  shop: { id: Id; name: string };
  items: MandateItemView[];
  /** How the interval was computed — shown to the buyer as is. */
  estimate: { intervalDays: number; basedOn: number; confidence: number; explanation: string };
  nextOrder: Pick<Order, 'id' | 'total' | 'status' | 'scheduledFor'> | null;
  /** Charged this calendar month, for the month budget. */
  monthSpent: Kopecks;
}

export type MandateCommand = 'accept' | 'pause' | 'cancel' | 'edit';

export interface MandateEditInput {
  items?: { productId: Id; qty: number }[];
  budgetPerOrder?: Kopecks;
  budgetPerMonth?: Kopecks;
}

export interface OrderView extends Order {
  buyerName: string;
  itemsText: string;
}

export interface Dashboard {
  shop: ShopPublic;
  regularBuyers: {
    buyerId: Id;
    name: string;
    products: string;
    intervalDays: number;
    nextOrderAt: IsoDate | null;
    mandateStatus: Mandate['status'] | null;
    monthlyRevenue: Kopecks;
  }[];
  upcomingOrders: OrderView[];
  /** Next 30 days, one point per day. */
  forecast: { date: IsoDate; revenue: Kopecks; orders: number }[];
  forecastRevenue: Kopecks;
  /** Units needed by product over 30 days, for purchasing. */
  forecastDemand: { title: string; qty: number; unit: string; inStock?: number }[];
  pendingStock: OrderView[];
  events: EventLog[];
}

/** One step of the demo scenario, from GET /api/demo/timeline. */
export interface DemoEvent {
  id: Id;
  at: IsoDate;
  actor: EventLog['actor'];
  /** DoD step 1..7 from ARCHITECTURE.md. */
  step: number;
  title: string;
  detail?: string;
  /** true = real call/payment/receipt; false = simulated (time, delivery). */
  real: boolean;
  mcp?: {
    tool: string;
    args: string;
    status: string;
    receiptStatus?: 'pending' | 'succeeded' | 'canceled' | null;
    id?: string;
  };
}

export interface DemoTimeline {
  /** Simulated "now" of the demo clock. */
  now: IsoDate;
  events: DemoEvent[];
}

export interface DemoMetrics {
  before: { steps: number; fields: number; source: string };
  after: { taps: number };
  mcpCalls: number;
  payments: number;
  receipts: number;
  shops: number;
}

export type DemoSimulateInput =
  | { action: 'advance'; days: number }
  | { action: 'connect_second_shop' }
  | { action: 'reset' };

export interface Api {
  createShop(input: CreateShopInput): Promise<CreateShopResult>;
  uploadCatalog(shopId: Id, rows: RawRow[]): Promise<CatalogResult>;
  getDashboard(shopId: Id): Promise<Dashboard>;
  confirmStock(orderId: Id): Promise<Order>;
  getShopByInvite(inviteCode: string): Promise<ShopPublic>;
  join(inviteCode: string, input: JoinInput): Promise<JoinResult>;
  getBuyerShops(buyerId: Id): Promise<ShopPublic[]>;
  getProducts(shopId: Id): Promise<Product[]>;
  getMandates(buyerId: Id): Promise<MandateView[]>;
  checkout(input: CheckoutInput): Promise<CheckoutResult>;
  orderAction(orderId: Id, action: OrderAction, days?: number): Promise<OrderActionResult>;
  mandate(mandateId: Id, command: MandateCommand, body?: MandateEditInput): Promise<MandateView>;
  demoTimeline(): Promise<DemoTimeline>;
  demoMetrics(): Promise<DemoMetrics>;
  demoSimulate(input: DemoSimulateInput): Promise<DemoTimeline>;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

async function req<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(BASE + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? data?.message ?? `Ошибка ${res.status}`);
  return data as T;
}

const e = encodeURIComponent;

export const httpApi: Api = {
  createShop: (input) => req('POST', '/api/shops', input),
  uploadCatalog: (shopId, rows) => req('POST', `/api/shops/${e(shopId)}/catalog`, { rows }),
  getDashboard: (shopId) => req('GET', `/api/shops/${e(shopId)}/dashboard`),
  confirmStock: (orderId) => req('POST', `/api/orders/${e(orderId)}/stock`),
  getShopByInvite: (code) => req('GET', `/api/join/${e(code)}`),
  join: (code, input) => req('POST', `/api/join/${e(code)}`, input),
  getBuyerShops: (buyerId) => req('GET', `/api/buyers/${e(buyerId)}/shops`),
  getProducts: (shopId) => req('GET', `/api/shops/${e(shopId)}/products`),
  getMandates: (buyerId) => req('GET', `/api/buyers/${e(buyerId)}/mandates`),
  checkout: (input) => req('POST', '/api/orders', input),
  orderAction: (orderId, action, days) => req('POST', `/api/orders/${e(orderId)}/action`, { action, days }),
  mandate: (id, command, body) => req('POST', `/api/mandates/${e(id)}/${command}`, body ?? {}),
  demoTimeline: () => req('GET', '/api/demo/timeline'),
  demoMetrics: () => req('GET', '/api/demo/metrics'),
  demoSimulate: (input) => req('POST', '/api/demo/simulate', input),
};

export const isMock = import.meta.env.VITE_MOCK === '1';

let mockApi: Promise<Api> | null = null;
const loadMock = () => (mockApi ??= import('./mock').then((m) => m.createMockApi()));

/** The app's client: mock when VITE_MOCK=1, otherwise HTTP. Mock data is a separate chunk. */
export const api: Api = new Proxy({} as Api, {
  get: (_, name: keyof Api) =>
    (...args: unknown[]) =>
      isMock
        ? loadMock().then((m) => (m[name] as (...a: unknown[]) => Promise<unknown>)(...args))
        : (httpApi[name] as (...a: unknown[]) => Promise<unknown>)(...args),
});

/**
 * The jury page must work even if the server is down: fall back to the mock timeline
 * and say so on screen (`offline: true`).
 */
export async function withDemoFallback<T>(call: (a: Api) => Promise<T>): Promise<{ data: T; offline: boolean }> {
  try {
    return { data: await call(api), offline: isMock };
  } catch {
    return { data: await call(await loadMock()), offline: true };
  }
}
