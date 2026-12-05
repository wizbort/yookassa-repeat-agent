// Live smoke test against the hackathon test shop. Moves test money only.
// Run: npm run build -w @regulyar/yookassa && node --env-file=.env scripts/smoke-yookassa.ts
import { buildReceipt, createYooKassaClient, receiptTotal, waitForReceipt } from '@regulyar/yookassa';

const KNOWN_PAYMENT = '32a60521-000f-5001-8000-1fd259a27e69';
const SAVED_METHOD = '32a604f2-000f-5001-a000-16f97a69e209';

const client = createYooKassaClient({ url: process.env.YOOKASSA_MCP_URL!, token: process.env.YOOKASSA_MCP_TOKEN! });
const customer = { email: 'smoke@example.com' };
const rub = (k: number) => `${(k / 100).toFixed(2)} ₽`;

const list = await client.getPayments({ limit: 5 });
console.log(`get_payments: ${list.items.length} shown`);
for (const p of list.items) console.log(`  ${p.id} ${p.status} ${rub(p.amount)} ${p.description ?? ''}`);

const known = await client.getReceipts({ paymentId: KNOWN_PAYMENT });
for (const r of known.items) {
  console.log(`get_receipts(${KNOWN_PAYMENT}): ${r.id} ${r.type} ${r.status}`);
  for (const i of r.items) console.log(`  ${i.description} × ${i.quantity} @ ${rub(i.price)}`);
}

const chargeReceipt = buildReceipt({
  taxSystemCode: 1,
  vatCode: 1,
  customer,
  items: [
    { title: 'Пробник корма для кошек 100 г', price: 4900, qty: 2 },
    { title: 'Пакеты для лотка', price: 3000, qty: 1 },
  ],
});
const charge = await client.createPayment({
  amount: receiptTotal(chargeReceipt),
  description: 'Smoke: повтор по сохранённому методу',
  receipt: chargeReceipt,
  paymentMethodId: SAVED_METHOD,
});
console.log(`create_payment (saved method): ${charge.id} ${charge.status} ${rub(charge.amount)}`);

const refundReceipt = buildReceipt({ taxSystemCode: 1, vatCode: 1, customer, items: [{ title: 'Пакеты для лотка', price: 3000, qty: 1 }] });
const refund = await client.createRefund({ paymentId: charge.id, amount: receiptTotal(refundReceipt), description: 'Smoke: недовоз', receipt: refundReceipt });
console.log(`create_refund (partial): ${refund.id} ${refund.status} ${rub(refund.amount)}`);
console.log(`get_refund: ${(await client.getRefund(refund.id)).status}`);

for (const target of [{ paymentId: charge.id }, { refundId: refund.id }]) {
  try {
    const r = await waitForReceipt(client, target, { timeoutMs: 90_000 });
    console.log(`receipt ${JSON.stringify(target)}: ${r.id} ${r.type} ${r.status} fd=${r.fiscalDocumentNumber ?? '-'}`);
  } catch (e) {
    console.log(`receipt ${JSON.stringify(target)}: ${(e as Error).message}`);
  }
}
