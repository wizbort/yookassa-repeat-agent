// Shared domain contract for Регуляр. See ARCHITECTURE.md. Money is integer kopecks.

export type Kopecks = number;
export type Id = string;
/** UTC instant, `Date.toISOString()`. Calendar logic (month budgets, T-3 reminders) uses Europe/Moscow. */
export type IsoDate = string;

export type ShopCategory = 'pets' | 'water' | 'coffee' | 'supplements' | 'other';

export interface Shop {
  id: Id;
  name: string;
  category: ShopCategory;
  taxSystemCode: number;
  vatCode: number;
  /** Encrypted at rest; never logged. */
  mcpToken: string;
  inviteCode: string;
  stockMode: 'auto' | 'manual';
  createdAt: IsoDate;
}

export interface PackSize {
  value: number;
  unit: 'kg' | 'g' | 'l' | 'pcs';
}

export interface Product {
  id: Id;
  shopId: Id;
  sku: string;
  title: string;
  /** Same product under different names maps to one key. */
  normalizedKey: string;
  packSize: PackSize | null;
  price: Kopecks;
  inStock: boolean;
  category: string;
}

/** Same shape as the receipt customer. */
export type BuyerContact = { email: string } | { phone: string };

export interface Buyer {
  id: Id;
  telegramId: number | null;
  name: string;
  /** Required for the 54-FZ receipt. */
  contact: BuyerContact;
  createdAt: IsoDate;
}

export interface Membership {
  buyerId: Id;
  shopId: Id;
  joinedAt: IsoDate;
  /** Saved payment method belongs to the shop account; Mandate.paymentMethodId is a copy. */
  paymentMethodId: string | null;
}

export interface LineItem {
  productId: Id;
  /** Integer ≥ 1. */
  qty: number;
  /** Unit price; total = Σ price × qty = receipt total. */
  price: Kopecks;
}

export interface Purchase {
  id: Id;
  shopId: Id;
  buyerId: Id;
  /** Null for imported history. */
  paymentId: string | null;
  items: LineItem[];
  total: Kopecks;
  paidAt: IsoDate;
  source: 'storefront' | 'mandate' | 'import';
}

export type MandateStatus = 'proposed' | 'active' | 'paused' | 'cancelled';

/** «Поручение» — standing repeat order with a budget. */
export interface Mandate {
  id: Id;
  shopId: Id;
  buyerId: Id;
  /** One mandate per product key (normalizedKey). */
  productKey: string;
  items: { productId: Id; qty: number }[];
  budgetPerOrder: Kopecks;
  budgetPerMonth: Kopecks;
  paymentMethodId: string | null;
  status: MandateStatus;
  /** Opt-in only: charge without asking. Default false. */
  autoConfirm: boolean;
  nextOrderAt: IsoDate | null;
  createdAt: IsoDate;
  /** Days one delivery lasts (from buildOffer, adjusted by buyer answers). */
  intervalDays: number;
}

export interface ConsumptionEstimate {
  buyerId: Id;
  /** History is per shop. */
  shopId: Id;
  /** normalizedKey, pack size excluded. */
  productKey: string;
  /** Base units: kg, l or pcs. */
  unitsPerDay: number;
  confidence: number;
  basedOn: number;
  updatedAt: IsoDate;
}

export type OrderStatus =
  | 'scheduled'
  | 'reminded'
  | 'confirmed'
  | 'stock_confirmed'
  /** Charge in flight: claimed with chargeRef before create_payment (no double charge). */
  | 'charging'
  | 'paid'
  | 'invoiced'
  | 'delivering'
  | 'delivered'
  | 'skipped'
  | 'cancelled'
  | 'refunded'
  | 'failed';

export interface Order {
  id: Id;
  mandateId: Id | null;
  shopId: Id;
  buyerId: Id;
  items: LineItem[];
  total: Kopecks;
  status: OrderStatus;
  scheduledFor: IsoDate;
  paymentId: string | null;
  invoiceId: string | null;
  refundId: string | null;
  receiptStatus: 'pending' | 'succeeded' | 'canceled' | null;
  /** `R-<orderId>-<attempt>`, put into the create_payment description for reconciliation. */
  chargeRef: string | null;
  chargeStartedAt: IsoDate | null;
  remindedAt: IsoDate | null;
  /** Manual stock: not confirmed by this time → cancel, no charge. */
  stockDeadlineAt: IsoDate | null;
  /** Reminders left without an answer; the second silence skips the cycle. */
  missedReminders?: number;
}

/** Events accepted by the order state machine (`transition`). */
export type OrderEvent =
  | 'remind'
  | 'confirm'
  | 'stock_confirm'
  | 'charge'
  | 'pay'
  | 'invoice'
  | 'fail'
  | 'ship'
  | 'deliver'
  | 'reschedule'
  | 'skip'
  | 'cancel'
  | 'refund';

export type ReminderAction = 'confirm' | 'earlier' | 'postpone' | 'skip' | 'edit_cart' | 'cancel_mandate';

export interface EventLog {
  id: Id;
  at: IsoDate;
  actor: 'agent' | 'buyer' | 'shop' | 'system';
  type: string;
  payload: Record<string, unknown>;
}

export type ChargeDecision =
  | { kind: 'charge_saved_method'; total: Kopecks }
  | { kind: 'invoice'; total: Kopecks; reason: 'over_order_budget' | 'over_month_budget' | 'new_item' | 'no_saved_method' }
  /** Nothing to do yet: no charge and no invoice. */
  | { kind: 'hold'; total: Kopecks; reason: 'not_confirmed' | 'awaiting_stock' | 'mandate_inactive' };
