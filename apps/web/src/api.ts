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
import { tg } from './telegram';

/** imageUrl: price-list column «Фото»/«Изображение»/«image» (http(s) URL), stored by the server. */
export type ProductPatch = Partial<Pick<Product, 'title' | 'price' | 'inStock'>> & { imageUrl?: string | null };
export type { Buyer, EventLog, Id, IsoDate, Kopecks, Mandate, Order, PackSize, Product, Shop, ShopCategory };

/** Shop as the API returns it: the YooKassa token never leaves the server. */
export type ShopPublic = Omit<Shop, 'mcpToken'> & { inviteUrl: string; /** DEMO_MODE shop on the server's test YooKassa token. */ isTest?: boolean };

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
  /** DEMO_MODE: connect the server's test YooKassa shop instead of the merchant's own token. */
  demoToken?: boolean;
  priceList?: RawRow[];
}

export interface CreateShopResult {
  shop: ShopPublic;
  inviteUrl: string;
  /** Returned once; the server keeps only its hash. Cabinet routes need it as Bearer. */
  adminToken: string;
  catalog?: CatalogResult;
}

export interface JoinInput {
  name: string;
  contact: BuyerContact;
}

export interface JoinResult {
  buyer: Buyer;
  shop: ShopPublic;
  /** Signed buyer token for the web (outside Telegram); kept in sessionStorage. */
  token?: string;
  /** DEMO_MODE: which product the buyer «already bought» — buy it again to see the offer. */
  demoNote?: string;
}

/** The buyer is identified by the auth header, never by the body. */
export interface CheckoutInput {
  shopId: Id;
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
  /** confirmationUrl: invoice link when the order is over budget. */
  nextOrder: (Pick<Order, 'id' | 'total' | 'status' | 'scheduledFor'> & { confirmationUrl?: string | null }) | null;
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
  /** Planned mandate revenue: 30 days plus each active mandate's next order just past them. */
  forecastRevenue: Kopecks;
  /** Orders counted in forecastRevenue (server ecffcdf+). */
  forecastOrders?: number;
  /** Next order of each active mandate, sorted by date (server ecffcdf+). */
  nextMandateOrders?: { mandateId: Id; buyerName: string; date: IsoDate; total: Kopecks; products: string | string[] }[];
  /** Units needed by product over 30 days, for purchasing. */
  forecastDemand: { title: string; qty: number; unit: string; packs?: number; revenue?: Kopecks; inStock?: number }[];
  /** Upsell for shops without automatic stock: orders lost because stock was not confirmed in time. */
  lostByStockTimeout?: { orders: number; revenue: Kopecks; text: string };
  pendingStock: OrderView[];
  events: EventLog[];
  /** Latest YooKassa MCP calls of this shop, newest first (≤ 20). */
  mcpCalls?: McpCall[];
}

export interface McpCall {
  at: IsoDate;
  tool: string;
  status: string;
  amount: Kopecks | null;
  args: string;
  real: boolean;
  receiptStatus?: string | null;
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
  realMcpCalls?: number;
  activeMandates?: number;
  payments: number;
  receipts: number;
  shops: number;
}

/** A bot message mirrored for buyers without Telegram: same text and buttons. */
export interface InboxMessage {
  id: Id;
  at: IsoDate;
  text: string;
  buttons: { text: string; data?: string; url?: string }[][];
  orderId: Id | null;
  shopId: Id | null;
}

export interface DemoBuyer {
  name: string;
  shop: string;
  contact: string;
  /** `/s/<invite>?t=<token>` — opens the web storefront as this demo buyer. */
  link: string;
}

export type DemoSimulateInput =
  | { action: 'advance'; days: number }
  | { action: 'connect_second_shop' }
  | { action: 'reset' };

export interface Api {
  createShop(input: CreateShopInput): Promise<CreateShopResult>;
  uploadCatalog(shopId: Id, rows: RawRow[]): Promise<CatalogResult>;
  getDashboard(shopId: Id): Promise<Dashboard>;
  /** Shop edits the AI-built storefront: title, price (kopecks), in stock. */
  updateProduct(shopId: Id, productId: Id, patch: ProductPatch): Promise<Product>;
  /** hidden: true when purchases or mandates still refer to it (removed from the storefront, kept in history). */
  deleteProduct(shopId: Id, productId: Id): Promise<{ ok: true; hidden?: boolean }>;
  confirmStock(shopId: Id, orderId: Id): Promise<Order>;
  getShopByInvite(inviteCode: string): Promise<ShopPublic>;
  /** Mini App: an empty body reuses the buyer the bot already onboarded (initData header only). */
  join(inviteCode: string, input: JoinInput | Record<string, never>): Promise<JoinResult>;
  /** The buyer behind initData / link token, with contact once the bot asked for it. */
  getMe(): Promise<Buyer>;
  getBuyerShops(): Promise<ShopPublic[]>;
  getProducts(shopId: Id): Promise<Product[]>;
  getMandates(): Promise<MandateView[]>;
  checkout(input: CheckoutInput): Promise<CheckoutResult>;
  orderAction(orderId: Id, action: OrderAction, days?: number): Promise<OrderActionResult>;
  mandate(mandateId: Id, command: MandateCommand, body?: MandateEditInput): Promise<MandateView>;
  demoTimeline(): Promise<DemoTimeline>;
  demoMetrics(): Promise<DemoMetrics>;
  demoSimulate(input: DemoSimulateInput): Promise<DemoTimeline>;
  /** DEMO_MODE tour: pay the buyer's pending storefront order with the seed's saved test card (real create_payment, or 'stub'). */
  tourPay(orderId: Id): Promise<{ mode: 'real' | 'stub'; paymentId: string; status: string; order: Order }>;
  /** Latest YooKassa MCP calls of a shop, newest first (admin). */
  getShopMcp(shopId: Id): Promise<{ calls: McpCall[] }>;
  /** Partial refund of a paid order (buyer): POST /api/orders/:id/action {action:'refund', amount}. */
  refundOrder(orderId: Id, amount: Kopecks): Promise<unknown>;
  /** DEMO_MODE: the mandate's next order goes over budget → create_invoice + get_invoice (payment link). */
  tourInvoice(): Promise<{ invoiceId: string; url: string; status: string; amount: Kopecks }>;
  /** Seeded demo shop dashboard, masked, no auth (for the jury). */
  demoDashboard(shop?: 'hvost' | 'rodnik'): Promise<Dashboard>;
  demoBuyers(): Promise<DemoBuyer[]>;
  getInbox(): Promise<InboxMessage[]>;
  /** Press a message button (its `data`). */
  pressButton(data: string): Promise<{ message: string }>;
  /** Free-text answer, parsed by the AI into the same actions. */
  reply(text: string): Promise<{ message: string }>;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Seconds, from Retry-After (rate-limited demo simulate). */
    public retryAfter?: number,
  ) {
    super(message);
  }
}

// --- Auth (ARCHITECTURE.md → Architecture review decisions, P0.2) ---
const BUYER_TOKEN = 'regulyar.t';
const adminKey = (shopId: Id) => `regulyar.admin.${shopId}`;

export const auth = {
  /** The bot's web link carries `?t=<signed token>`: keep it for this tab, drop it from the address bar. */
  captureLinkToken() {
    const url = new URL(location.href);
    // Shop bot «Открыть кабинет»: /shop/<id>?key=<adminToken>.
    const key = url.searchParams.get('key');
    const shopId = url.pathname.match(/^\/shop\/([^/]+)/)?.[1];
    if (key && shopId && shopId !== 'new') {
      localStorage.setItem(adminKey(decodeURIComponent(shopId)), key);
      url.searchParams.delete('key');
      history.replaceState(null, '', url);
    }
    const t = url.searchParams.get('t');
    if (!t) return;
    sessionStorage.setItem(BUYER_TOKEN, t);
    localStorage.removeItem('regulyar.buyer'); // display profile of whoever used this browser before
    url.searchParams.delete('t');
    history.replaceState(null, '', url);
  },
  buyerToken: () => sessionStorage.getItem(BUYER_TOKEN),
  setBuyerToken: (t: string) => sessionStorage.setItem(BUYER_TOKEN, t),
  /** Signed in as a buyer: inside Telegram (initData) or with a link token. */
  hasBuyer: () => Boolean(tg?.initData || sessionStorage.getItem(BUYER_TOKEN)),
  adminToken: (shopId: Id) => localStorage.getItem(adminKey(shopId)),
  setAdminToken: (shopId: Id, t: string) => localStorage.setItem(adminKey(shopId), t),
};

function buyerHeaders(): Record<string, string> {
  if (tg?.initData) return { 'X-Telegram-Init-Data': tg.initData };
  const t = auth.buyerToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

function adminHeaders(shopId: Id): Record<string, string> {
  const t = auth.adminToken(shopId);
  return t ? { Authorization: `Bearer ${t}` } : {};
}

const BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

async function req<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(BASE + path, {
    method,
    headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: { error?: string; message?: string } | null = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON error page from a proxy */
  }
  if (!res.ok) {
    const fallback = res.status === 401 || res.status === 403 ? 'Нет доступа — откройте ссылку из бота ещё раз' : `Ошибка ${res.status}`;
    throw new ApiError(res.status, data?.error ?? data?.message ?? fallback, Number(res.headers.get('Retry-After')) || undefined);
  }
  return data as T;
}

const e = encodeURIComponent;

export const httpApi: Api = {
  createShop: (input) => req('POST', '/api/shops', input),
  uploadCatalog: (shopId, rows) => req('POST', `/api/shops/${e(shopId)}/catalog`, { rows }, adminHeaders(shopId)),
  getDashboard: (shopId) => req('GET', `/api/shops/${e(shopId)}/dashboard`, undefined, adminHeaders(shopId)),
  updateProduct: (shopId, productId, patch) => req('PATCH', `/api/shops/${e(shopId)}/products/${e(productId)}`, patch, adminHeaders(shopId)),
  deleteProduct: (shopId, productId) => req('DELETE', `/api/shops/${e(shopId)}/products/${e(productId)}`, undefined, adminHeaders(shopId)),
  confirmStock: (shopId, orderId) => req('POST', `/api/orders/${e(orderId)}/stock`, {}, adminHeaders(shopId)),
  getShopByInvite: (code) => req('GET', `/api/join/${e(code)}`),
  join: (code, input) => req('POST', `/api/join/${e(code)}`, input, buyerHeaders()),
  getBuyerShops: () => req('GET', '/api/buyers/me/shops', undefined, buyerHeaders()),
  getMe: () => req('GET', '/api/buyers/me', undefined, buyerHeaders()),
  getProducts: (shopId) => req('GET', `/api/shops/${e(shopId)}/products`, undefined, buyerHeaders()),
  getMandates: () => req('GET', '/api/buyers/me/mandates', undefined, buyerHeaders()),
  checkout: (input) => req('POST', '/api/orders', input, buyerHeaders()),
  orderAction: (orderId, action, days) => req('POST', `/api/orders/${e(orderId)}/action`, { action, days }, buyerHeaders()),
  mandate: (id, command, body) => req('POST', `/api/mandates/${e(id)}/${command}`, body ?? {}, buyerHeaders()),
  demoTimeline: () => req('GET', '/api/demo/timeline'),
  demoMetrics: () => req('GET', '/api/demo/metrics'),
  demoSimulate: (input) => req('POST', '/api/demo/simulate', input),
  demoDashboard: (shop) => req('GET', `/api/demo/dashboard${shop ? `?shop=${shop}` : ''}`),
  demoBuyers: () => req('GET', '/api/demo/buyers'),
  tourPay: (orderId) => req('POST', '/api/demo/tour/pay', { orderId }, buyerHeaders()),
  getShopMcp: (shopId) => req('GET', `/api/shops/${e(shopId)}/mcp`, undefined, adminHeaders(shopId)),
  tourInvoice: () => req('POST', '/api/demo/tour/invoice', {}, buyerHeaders()), // {} = the buyer's latest active mandate
  refundOrder: (orderId, amount) => req('POST', `/api/orders/${e(orderId)}/action`, { action: 'refund', amount }, buyerHeaders()),
  getInbox: () => req('GET', '/api/buyers/me/inbox', undefined, buyerHeaders()),
  pressButton: (data) => req('POST', '/api/actions', { data }, buyerHeaders()),
  reply: (text) => req('POST', '/api/buyers/me/reply', { text }, buyerHeaders()),
};

export const isMock = import.meta.env.VITE_MOCK === '1';

let mockApi: Promise<Api> | null = null;
export const loadMock = () => (mockApi ??= import('./mock').then((m) => m.createMockApi()));

/** The app's client: mock when VITE_MOCK=1, otherwise HTTP. Mock data is a separate chunk. */
export const api: Api = new Proxy({} as Api, {
  get: (_, name: keyof Api) =>
    (...args: unknown[]) =>
      isMock
        ? loadMock().then((m) => (m[name] as (...a: unknown[]) => Promise<unknown>)(...args))
        : (httpApi[name] as (...a: unknown[]) => Promise<unknown>)(...args),
});

/**
 * The jury page must work even if the server is down: on a network error or 5xx fall back to the
 * mock data and say so on screen (`offline: true`). 4xx (e.g. 429 rate limit) is the server's answer: rethrow.
 */
export async function withDemoFallback<T>(call: (a: Api) => Promise<T>): Promise<{ data: T; offline: boolean }> {
  try {
    return { data: await call(api), offline: isMock };
  } catch (err) {
    if (err instanceof ApiError && err.status < 500) throw err;
    return { data: await call(await loadMock()), offline: true };
  }
}
