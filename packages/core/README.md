# @regulyar/core

Pure domain logic for Регуляр: no I/O, no clock (pass `now`), no randomness. Money is integer kopecks.
Everything is exported from `src/index.ts`. Inputs are never mutated; functions return new objects.

**Units.** Consumption is counted in base units: kg (`g` converted), l or pcs (`packSize: null` = 1 pc per item).
`unitsOf(product, qty)` / `packUnits(pack)`.

## Consumption and scheduling
- `estimateConsumption(purchases, products, now, { alpha = 0.5, typicalUnitsPerDay?: { [key]: rate } })` → `ConsumptionEstimate[]` per buyer and `normalizedKey`. Rate per interval = units bought / days to the next restock (2 packs = 2× units), exponentially smoothed. Same-day purchases are one restock; an early top-up (less than half of the stock could have been used) is merged into the running interval. Needs ≥ 2 restocks, or a typical rate (seeds smoothing, confidence 0.3).
- `predictRunOut(estimate, lastPurchase, unitsBought)` → `Date`.
- `planNextOrder(mandate, estimates, now, { products, purchases?, safetyDays = 2, mergeWindowDays = 7 })` → `{ scheduledFor, reminderAt, items }`. Per item: run-out from the last restock in `purchases` (or the mandate basket delivered at `now`) minus `safetyDays`; earliest wins, items due within the merge window join, items without an estimate ride along. `scheduledFor` ≥ now + 1 day; `reminderAt` = 3 days before (not before now). Throws if no item has an estimate.
- `intervalFor(mandate, estimates, products)` → days one basket lasts.
- `recalcAfterSubstitution(estimate, oldPack, newPack, qty = 1)` → interval days for the substitute (throws if measures differ).

## Offer
- `shouldOfferMandate(purchases, productKey, products)` → `true` from the 2nd restock of the key by one buyer.
- `buildOffer(estimate, items, products)` → `{ items, intervalDays, budgetPerOrder, budgetPerMonth, explanation }`. Per order = basket total rounded up (100 ₽ steps up to 1 000 ₽, 500 ₽ up to 10 000 ₽, then 1 000 ₽): 2 840 ₽ → 3 000 ₽. Per month = per order × `ceil(31 / intervalDays)` (most deliveries in a month), rounded up to 1 000 ₽. Store `intervalDays` in `Mandate.intervalDays`.
- Helpers: `formatRub(kopecks)` → `"2 840 ₽"`, `plural(n, forms)`, `duration(days)` → `"3 недели"`.

## Reminder answers
- `applyReminderAction(order, mandate, estimate, action, now, { postponeDays = 3, earlierDays = 2 })` → `{ order, mandate, estimate, events }`. Never charges.
  - `confirm` → order `confirmed`.
  - `earlier` → rate × 1.15, delivery 2 days sooner (not before tomorrow), status unchanged (still needs `confirm`).
  - `postpone` → rate × 0.9, delivery + `postponeDays`, status `scheduled` (remind again).
  - `skip` → rate × 0.8, order `skipped`, `nextOrderAt` = old date + new interval.
  - `edit_cart` → event only. `cancel_mandate` → mandate `cancelled`, `nextOrderAt: null`, unpaid order `cancelled` (paid order kept; refund separately).
- `applyNoAnswer(order, mandate, now, { nextSlotDays = 1 })` — reminder deadline passed. 1st silence: delivery moves one slot, `missedReminders = 1`, re-send the reminder. 2nd: order `skipped`, next cycle after `intervalDays`. Rate unchanged.

## Money
- `decideCharge(order, mandate, monthToDateSpent)` → `ChargeDecision`:
  `hold` (`mandate_inactive` | `not_confirmed` unless `autoConfirm`) → `invoice` (`no_saved_method` | `new_item` | `over_order_budget` | `over_month_budget`) → `charge_saved_method`. Budget equality is within budget. Throws if the order is not this mandate's, already processed (`paid`, `invoiced`, …) or its total ≠ Σ price × qty.
- `monthToDateSpent(purchases, { buyerId, shopId }, now)` — `source: 'mandate'` purchases in the current Moscow calendar month (UTC+3).

## Order state machine
- `transition(order, event)` → new order, or throws `InvalidTransitionError`. `canTransition(status, event)`.
  `scheduled →remind→ reminded →confirm→ confirmed →stock_confirm→ stock_confirmed →pay→ paid →ship→ delivering →deliver→ delivered`; `stock_confirmed →invoice→ invoiced →pay→ paid`; `stock_confirmed →fail→ failed →pay|invoice`; `reschedule` (scheduled/reminded → scheduled); `skip`, `cancel` before payment; `refund` after payment. `skipped`, `cancelled`, `refunded` are terminal.

## Merchant dashboard
- `forecastDemand(mandates, estimates, products, now, days = 30)` → `{ orders: [{ date, mandateId, shopId, buyerId, items, total }], revenue, byProduct: [{ productId, title, qty, units, unit, revenue }] }`. Active mandates only, current prices, repeats every `intervalDays` (or from estimates); overdue orders count at `now`.

## Contract additions (types.ts, all additive)
`Mandate.intervalDays?`, `Order.missedReminders?`, `OrderEvent`, `ChargeDecision` kind `hold`.

```bash
npm run build -w @regulyar/core && npm test -w @regulyar/core
```
