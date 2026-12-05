# @regulyar/core

Pure domain logic for Регуляр: no I/O, no clock (pass `now: Date`; never `Date.now()`), no randomness. Money is integer kopecks; `LineItem.price` is the unit price, `qty` an integer ≥ 1. `IsoDate` is a UTC instant; calendar months are Europe/Moscow.
Everything is exported from `src/index.ts`. Inputs are never mutated; functions return new objects.

**Units.** Consumption is counted in base units: kg (`g` converted), l or pcs (`packSize: null` = 1 pc per item).
`unitsOf(product, qty)` / `packUnits(pack)`.

## Consumption and scheduling
- `estimateConsumption(purchases, products, now, { alpha = 0.5, typicalUnitsPerDay?: { [key]: rate } })` → `ConsumptionEstimate[]` per buyer, shop and `normalizedKey` (pack size excluded, so a 2 kg → 4 kg substitute keeps the estimate). Rate per interval = units bought / days to the next restock (2 packs = 2× units), exponentially smoothed. Same-day purchases are one restock; an early top-up (less than half of the stock could have been used) is merged into the running interval. Needs ≥ 2 restocks, or a typical rate (seeds smoothing, confidence 0.3).
- `predictRunOut(estimate, lastPurchase, unitsBought)` → `Date`.
- `planNextOrder(mandate, estimates, now, { products, purchases?, safetyDays = 2 })` → `{ scheduledFor, reminderAt }`. One mandate = one product key: run-out from the last restock of `mandate.productKey` in that shop (or the mandate basket delivered at `now`) minus `safetyDays`. `scheduledFor` ≥ now + 1 day; `reminderAt` = 3 days before (not before now). Throws without an estimate for the key.
- `findEstimate(estimates, { buyerId, shopId, productKey })`.
- `recalcAfterSubstitution(estimate, oldPack, newPack, qty = 1)` → interval days for the substitute (throws if measures differ).

## Offer
- `shouldOfferMandate(purchases, productKey, products)` → `true` from the 2nd restock of the key by one buyer.
- `buildOffer(estimate, items, products)` → `{ productKey, items, intervalDays, budgetPerOrder, budgetPerMonth, explanation }`. Per order = basket total rounded up (100 ₽ steps up to 1 000 ₽, 500 ₽ up to 10 000 ₽, then 1 000 ₽): 2 840 ₽ → 3 000 ₽. Per month = per order × `ceil(31 / intervalDays)` (most deliveries in a month), rounded up to 1 000 ₽. Store `productKey` and `intervalDays` in the mandate.
- Helpers: `formatRub(kopecks)` → `"2 840 ₽"`, `plural(n, forms)`, `duration(days)` → `"3 недели"`.

## Reminder answers
- `applyReminderAction(order, mandate, estimate, action, now, { postponeDays = 3, earlierDays = 2 })` → `{ order, mandate, estimate, events }`. Never charges.
  - `confirm` → order `confirmed`.
  - `earlier` → rate × 1.15, delivery 2 days sooner (not before tomorrow), status unchanged (still needs `confirm`).
  - `postpone` → rate × 0.9, delivery + `postponeDays`, status `scheduled`, `remindedAt: null` (remind again).
  - `skip` → rate × 0.8, order `skipped`, `nextOrderAt` = old date + new interval.
  - `edit_cart` → event only. `cancel_mandate` → mandate `cancelled`, `nextOrderAt: null`, unpaid order `cancelled` (paid order kept; refund separately).
- `applyNoAnswer(order, mandate, now, { nextSlotDays = 1 })` — reminder deadline passed. 1st silence: delivery moves one slot, `missedReminders = 1`, re-send the reminder. 2nd: order `skipped`, next cycle after `intervalDays`. Rate unchanged.

## Money
- `decideCharge(order, mandate, monthToDate, now)` → `ChargeDecision`:
  `hold` (`mandate_inactive` | `not_confirmed` unless `autoConfirm` | `awaiting_stock` until `stock_confirmed`) → `invoice` (`no_saved_method` | `new_item` | `over_order_budget` | `over_month_budget`) → `charge_saved_method`. Decides only from `stock_confirmed` or `failed` (retry). Budget equality is within budget. Throws if the order is not this mandate's, in flight (`charging`), already processed (`paid`, `invoiced`, …), has a non-integer/zero qty, or total ≠ Σ price × qty. On `charge_saved_method` the server claims the order (`stock_confirmed → charging` with `chargeRef`) before `create_payment`.
- `monthToDateSpent(entries: { kind: 'paid' | 'refund', amount, at }[], now)` — paid − refunds in the current Moscow calendar month, up to `now`. Caller passes the entries the budget covers (the mandate's orders and refunds).

## Order state machine
- `transition(order, event)` → new order, or throws `InvalidTransitionError`. `canTransition(status, event)`.
  `scheduled →remind→ reminded →confirm→ confirmed →stock_confirm→ stock_confirmed →charge→ charging →pay→ paid →ship→ delivering →deliver→ delivered`; `charging` ends only in `pay` | `fail`; `failed →charge→ charging` (retry) or `→invoice→ invoiced`; `stock_confirmed →invoice→ invoiced →pay→ paid`; `reschedule` (scheduled/reminded → scheduled); `skip`, `cancel` before payment; `refund` after payment. `skipped`, `cancelled`, `refunded` are terminal.

## Merchant dashboard
- `forecastDemand(mandates, estimates, products, now, days = 30)` → `{ orders: [{ date, mandateId, shopId, buyerId, items, total }], revenue, byProduct: [{ productId, title, qty, units, unit, revenue }] }`. Active mandates only, current prices, repeats every `mandate.intervalDays`; overdue orders count at `now`; no `nextOrderAt` → now + interval. `estimates` is currently unused (kept for signature stability).

## Contract (types.ts) beyond the original scaffold
From the architecture review: `OrderStatus 'charging'`; `Order.chargeRef`, `chargeStartedAt`, `remindedAt`, `stockDeadlineAt`; `ConsumptionEstimate.shopId`; `Membership.paymentMethodId`; `Mandate.productKey`, required `Mandate.intervalDays`; `BuyerContact = { email } | { phone }`; `Purchase.paymentId` nullable.
Core additions: `Order.missedReminders?`, `OrderEvent` (incl. `charge`), `ChargeDecision` kind `hold`.

```bash
npm run build -w @regulyar/core && npm test -w @regulyar/core
```
