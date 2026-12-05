// Seeds demo purchase history in the hackathon test shop (test money only).
// Run: npm run build -w @regulyar/yookassa && node --env-file=.env scripts/seed-demo.ts
//
// 1. One first payment per buyer with save_payment_method=required: the script prints its
//    confirmation_url and waits until a human pays it with the published test card
//    (5555 5555 5555 4444, any future date, any CVC).
// 2. Repeat purchases by the saved payment_method_id, with 54-FZ receipts.
// YooKassa timestamps are "now"; the app takes the intended purchase dates from seed-output.json.
// Resumable: progress is saved after every step; a rerun continues where it stopped
// (pending first payments are polled again, not recreated). SEED_WAIT_MIN sets the wait (default 30).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { buildReceipt, createYooKassaClient, receiptTotal } from '@regulyar/yookassa';

type Item = { title: string; price: number; qty: number }; // price in kopecks per unit
type Purchase = { daysAgo: number; items: Item[] };
type Plan = { name: string; shop: 'pets' | 'water'; contact: { email: string }; purchases: Purchase[] };

const SHOPS = { pets: 'Хвост и Миска', water: 'Родник 19' };

// purchases[0] is the first (hosted page) payment; the rest are repeats by saved method.
// Different spellings of one product and multi-pack orders on purpose: the app must normalize them.
const PLAN: Record<string, Plan> = {
  anna: {
    name: 'Анна',
    shop: 'pets',
    contact: { email: 'anna.demo@example.com' },
    purchases: [
      { daysAgo: 92, items: [{ title: 'Royal Canin Urinary S/O 2 кг', price: 299000, qty: 1 }, { title: 'Наполнитель комкующийся 10 л', price: 89000, qty: 1 }] },
      { daysAgo: 63, items: [{ title: 'RC Urinary 2кг', price: 299000, qty: 1 }, { title: 'Наполнитель комк. 10л', price: 89000, qty: 1 }] },
      { daysAgo: 35, items: [{ title: 'Роял Канин Уринари 2 кг', price: 289000, qty: 2 }] },
      { daysAgo: 12, items: [{ title: 'Наполнитель комкующийся 10 л', price: 89000, qty: 2 }, { title: 'Игрушка-мышь', price: 25000, qty: 1 }] },
    ],
  },
  mikhail: {
    name: 'Михаил',
    shop: 'pets',
    contact: { email: 'mikhail.demo@example.com' },
    purchases: [
      { daysAgo: 70, items: [{ title: 'Purina Pro Plan Medium Adult 3 кг', price: 249000, qty: 1 }] },
      { daysAgo: 47, items: [{ title: 'ProPlan Medium Adult курица 3кг', price: 249000, qty: 1 }, { title: 'Лакомство дентальное 7 шт', price: 39000, qty: 1 }] },
      { daysAgo: 25, items: [{ title: 'Про План Медиум Эдалт 3 кг', price: 255000, qty: 1 }] },
      { daysAgo: 3, items: [{ title: 'Purina Pro Plan Medium Adult 3 кг', price: 255000, qty: 1 }, { title: 'Лакомство дентальное 7 шт', price: 39000, qty: 1 }] },
    ],
  },
  olga: {
    name: 'Ольга',
    shop: 'water',
    contact: { email: 'olga.demo@example.com' },
    purchases: [
      { daysAgo: 56, items: [{ title: 'Вода питьевая 19 л', price: 39000, qty: 2 }, { title: 'Помпа механическая', price: 45000, qty: 1 }] },
      { daysAgo: 42, items: [{ title: 'Вода 19л', price: 39000, qty: 2 }] },
      { daysAgo: 27, items: [{ title: 'Бутыль воды 19 литров', price: 39000, qty: 2 }] },
      { daysAgo: 13, items: [{ title: 'Вода питьевая 19 л', price: 41000, qty: 2 }] },
    ],
  },
  sergey: {
    name: 'Сергей (офис)',
    shop: 'water',
    contact: { email: 'sergey.office.demo@example.com' },
    purchases: [
      { daysAgo: 35, items: [{ title: 'Вода питьевая 19 л', price: 39000, qty: 4 }, { title: 'Стаканчики 100 шт', price: 15000, qty: 1 }] },
      { daysAgo: 24, items: [{ title: 'Вода 19 л', price: 39000, qty: 4 }] },
      { daysAgo: 12, items: [{ title: 'Вода питьевая 19л', price: 41000, qty: 5 }] },
      { daysAgo: 2, items: [{ title: 'Вода 19 л', price: 41000, qty: 4 }, { title: 'Стаканчики 100 шт', price: 15000, qty: 1 }] },
    ],
  },
};

type PaymentRecord = { paymentId: string; status: string; amount: number; intendedDate: string; kind: 'first' | 'repeat'; items: Item[] };
type BuyerRecord = {
  name: string;
  shop: string;
  shopName: string;
  contact: { email: string };
  paymentMethodId: string | null;
  confirmationUrl?: string;
  payments: PaymentRecord[];
};
type Output = { generatedAt: string; note: string; buyers: Record<string, BuyerRecord> };

const OUT = new URL('./seed-output.json', import.meta.url);
const client = createYooKassaClient({ url: process.env.YOOKASSA_MCP_URL!, token: process.env.YOOKASSA_MCP_TOKEN! });
const waitMs = Number(process.env.SEED_WAIT_MIN ?? 30) * 60_000;
const today = new Date();
const dateAgo = (d: number) => new Date(today.getTime() - d * 86_400_000).toISOString().slice(0, 10);
const rub = (k: number) => `${(k / 100).toFixed(2)} ₽`;

const out: Output = existsSync(OUT)
  ? JSON.parse(readFileSync(OUT, 'utf8'))
  : {
      generatedAt: today.toISOString(),
      note: 'Demo history in the YooKassa test shop. amount/price in kopecks; intendedDate is the purchase date the app should use (YooKassa created_at is the seeding time).',
      buyers: {},
    };
const save = () => writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');

async function charge(key: string, plan: Plan, i: number, method?: string) {
  const p = plan.purchases[i];
  const receipt = buildReceipt({ taxSystemCode: 1, vatCode: 1, customer: plan.contact, items: p.items.map((x) => ({ ...x })) });
  const payment = await client.createPayment({
    amount: receiptTotal(receipt),
    description: `${SHOPS[plan.shop]}: заказ ${plan.name}`,
    receipt,
    ...(method ? { paymentMethodId: method } : { savePaymentMethod: 'required' as const }),
  });
  const rec: PaymentRecord = { paymentId: payment.id, status: payment.status, amount: payment.amount, intendedDate: dateAgo(p.daysAgo), kind: method ? 'repeat' : 'first', items: p.items };
  out.buyers[key].payments.push(rec);
  save();
  return { payment, rec };
}

// 1. First payments (hosted page).
for (const [key, plan] of Object.entries(PLAN)) {
  out.buyers[key] ??= { name: plan.name, shop: plan.shop, shopName: SHOPS[plan.shop], contact: plan.contact, paymentMethodId: null, payments: [] };
  const b = out.buyers[key];
  if (b.paymentMethodId || b.payments.length) continue;
  const { payment } = await charge(key, plan, 0);
  b.confirmationUrl = payment.confirmationUrl;
  save();
}

const pending = () => Object.entries(out.buyers).filter(([, b]) => !b.paymentMethodId && b.payments.length);
if (pending().length) {
  console.log('Pay each page with test card 5555 5555 5555 4444 (any future expiry, any CVC):');
  for (const [key, b] of pending()) console.log(`  ${key} (${rub(b.payments[0].amount)}): ${b.confirmationUrl}`);
}

const deadline = Date.now() + waitMs;
while (pending().length && Date.now() < deadline) {
  for (const [key, b] of pending()) {
    const first = b.payments[0];
    const p = await client.getPayment(first.paymentId);
    first.status = p.status;
    if (p.status === 'succeeded' && p.paymentMethodId) {
      b.paymentMethodId = p.paymentMethodId;
      delete b.confirmationUrl;
      console.log(`  ${key}: paid, payment_method_id ${p.paymentMethodId}`);
    } else if (p.status === 'canceled') {
      console.log(`  ${key}: first payment canceled — rerun to get a new page`);
      b.payments = [];
      delete b.confirmationUrl;
    }
    save();
  }
  if (pending().length) await new Promise((r) => setTimeout(r, 5_000));
}

// 2. Repeat purchases by saved method.
for (const [key, plan] of Object.entries(PLAN)) {
  const b = out.buyers[key];
  if (!b?.paymentMethodId) continue;
  for (let i = b.payments.length; i < plan.purchases.length; i++) {
    const { rec } = await charge(key, plan, i, b.paymentMethodId);
    console.log(`  ${key}: repeat ${rec.intendedDate} ${rec.paymentId} ${rec.status} ${rub(rec.amount)}`);
  }
}

let total = 0;
for (const [key, b] of Object.entries(out.buyers)) {
  const sum = b.payments.filter((p) => p.status === 'succeeded').reduce((s, p) => s + p.amount, 0);
  total += sum;
  console.log(`${key} (${b.shopName}): method ${b.paymentMethodId ?? 'NOT PAID YET'}, ${b.payments.length} payments, ${rub(sum)}`);
}
console.log(`Total succeeded: ${rub(total)}. Written ${OUT.pathname}`);
if (pending().length) process.exitCode = 2;
