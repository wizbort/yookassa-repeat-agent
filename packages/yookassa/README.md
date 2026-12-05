# @regulyar/yookassa

Client for the YooKassa hackathon MCP (`https://mcp.yookassa.ru/hackathon`): stateless JSON-RPC `tools/call` over HTTP POST with `Authorization: Bearer <token>`. Facts behind it: `docs/mcp/findings.md`, schemas: `docs/mcp/tools-list.json`.

**Money is integer kopecks** in every argument and result; the client converts to `"1234.00"` strings (RUB) on the wire.

## API

```ts
import { createYooKassaClient, buildReceipt, receiptTotal, waitForReceipt, YooKassaError } from '@regulyar/yookassa';

const yk = createYooKassaClient({ url: process.env.YOOKASSA_MCP_URL!, token: process.env.YOOKASSA_MCP_TOKEN! /*, fetchImpl */ });

const receipt = buildReceipt({
  taxSystemCode: 1, vatCode: 1,
  customer: { email: 'buyer@example.com' },          // or { phone: '79001234567' }
  items: [{ title: 'Корм 2 кг', price: 299000, qty: 2 }], // price per unit, kopecks
  // paymentSubject = 'commodity', paymentMode = 'full_payment'
});                                                    // → measure 'piece', internet true
const amount = receiptTotal(receipt);                  // Σ price × qty — must equal the payment amount
```

| Method | MCP tool | Returns |
|---|---|---|
| `createPayment({ amount, description (put chargeRef here), receipt, savePaymentMethod?: 'required'\|'optional', paymentMethodId? })` | `create_payment` | `Payment` |
| `getPayment(id)` | `get_payment` | `Payment` |
| `getPayments({ createdAtGte?, createdAtLte?, cursor?, limit?, status?, paymentMethod? })` | `get_payments` | `Page<Payment>` |
| `createInvoice({ amount, cart: [{description, price, quantity}], description?, expiresAt, receipt })` | `create_invoice` | `Invoice` |
| `getInvoice(id)` | `get_invoice` | `Invoice` |
| `createRefund({ paymentId, amount, description?, receipt })` | `create_refund` | `Refund` |
| `getRefund(id)` | `get_refund` | `Refund` |
| `getRefunds({ paymentId?, createdAtGte?, ..., status? })` | `get_refunds` | `Page<Refund>` |
| `getReceipts({ paymentId?, refundId?, createdAtGte?, ..., status? })` | `get_receipts` | `Page<FiscalReceipt>` |

- `Payment { id, status, amount, description?, createdAt, confirmationUrl?, paymentMethod?, paymentMethodId? }` — `confirmationUrl` is set for a first payment (hosted page); `paymentMethodId` appears after a payment with a saved method.
- `Invoice { id, status, amount, url?, expiresAt?, payment?: {id, status} }`
- `Refund { id, paymentId, status, amount, createdAt }`
- `FiscalReceipt { id, type: 'payment'|'refund', status, paymentId?, refundId?, registeredAt?, fiscalDocumentNumber?, items: [{ description, price, quantity, vatCode, paymentSubject?, paymentMode? }] }` — no buyer contact (MCP does not return it).
- `Page<T> { items, nextCursor? }`
- `waitForReceipt(yk, { paymentId } | { refundId }, { timeoutMs = 60000, intervalMs = 3000 })` polls `getReceipts` until the receipt is `succeeded` or `canceled` (right after creation it is `pending`); throws `YooKassaError` on timeout.

### Errors and retries
- `YooKassaError { message, details: { tool?, code?, httpStatus? } }` for MCP `isError` results (server text kept verbatim — YooKassa errors are instructions, e.g. `/id: must be at least 36 characters long`), JSON-RPC errors (`code`), HTTP errors (`httpStatus`), unparseable responses and receipt timeouts.
- Network errors are retried once **for `get_*` tools only**. `create_*` is never auto-retried (MCP has no idempotency key; a blind retry could charge twice): the error says the request may have reached YooKassa.
- `buildReceipt` throws `YooKassaError` on an empty contact (`{ email: '' }`, `{ phone: ' ' }`) or no items.
- The token is only sent in the `Authorization` header and never appears in errors or logs. Callers: don't log tokens or `paymentMethodId` at info level.

### Onboarding and crash reconciliation
- `validateToken(yk)` — `getPayments({ limit: 1 })`; throws `YooKassaError` (e.g. `httpStatus: 401`) for a bad shop token. Call before saving the token.
- `findPaymentByChargeRef(yk, chargeRef, createdAtGte)` → `Payment | null` — pages `getPayments` from `createdAtGte` and returns the payment whose `description` contains `chargeRef`. Put the `chargeRef` (`R-<orderId>-<attempt>`) into `createPayment`'s `description`; after a crash or a network error on `create_payment`, reconcile with this before any new attempt.

## Scripts (repo root, test money only)

```bash
npm run build -w @regulyar/yookassa
node --env-file=.env scripts/smoke-yookassa.ts   # list, receipts, repeat charge + partial refund
node --env-file=.env scripts/seed-demo.ts        # demo history → scripts/seed-output.json
```

`seed-demo.ts` creates one first payment per demo buyer (save method, hosted page), prints the `confirmation_url` and waits until a human pays it with test card `5555 5555 5555 4444`, then makes repeat purchases by `payment_method_id` with varied baskets and spellings. It is resumable (rerun continues). `seed-output.json` maps buyer → `paymentMethodId` → payments with items and **intended purchase dates** — YooKassa `created_at` is the seeding time, the app uses `intendedDate`.

## Smoke run (2026-12-06, test shop)

```
get_payments: 2 shown
  32a60521-000f-5001-8000-1fd259a27e69 succeeded 2990.00 ₽ Тест: повторный заказ по поручению
  32a604f2-000f-5001-a000-16f97a69e209 succeeded 2840.00 ₽ Тест: корм для кошек, первый заказ с сохранением карты
get_receipts(32a60521-…): ra-32a60522-0002-0050-8433-3b7a93c36c5f payment succeeded
  Корм для кошек 2 кг × 1 @ 2990.00 ₽
create_payment (saved method): 32a67452-000f-5001-9000-12749c179ff2 succeeded 128.00 ₽
create_refund (partial): 32a67453-0015-5001-9000-1ae8617fccaf succeeded 30.00 ₽
get_refund: succeeded
receipt {paymentId 32a67452-…}: ra-32a67453-0001-0050-0b52-f7f626fe2375 payment succeeded fd=3226426492
receipt {refundId 32a67453-…}: ra-32a67454-0001-0050-38d4-b188130230d2 refund succeeded fd=340610957
```

Summary: repeat charge by saved method succeeds immediately with no buyer action; partial refund with its own receipt succeeds immediately; both receipts went `pending` → `succeeded` within the 90 s poll.

## Seed run (2026-12-06, test shop)

4 buyers × 4 payments, all `succeeded`, 37 150 ₽ test money in total: anna (15 570 ₽) and mikhail (10 860 ₽) in the pet shop «Хвост и Миска», olga (3 610 ₽) and sergey (7 110 ₽) in the water shop «Родник 19». Intended dates run from 2026-09-04 to 2026-12-03. Ids, items and dates: `scripts/seed-output.json`.
