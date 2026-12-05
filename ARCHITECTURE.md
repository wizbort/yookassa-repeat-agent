# Регуляр — architecture and shared contracts

Source of truth for all parallel work. Product concept: `docs/concept.md`. Pre-check text sent to the jury: `docs/precheck/precheck-fields.md`. YooKassa MCP facts: `docs/mcp/findings.md`, `docs/mcp/tools-list.json`.

Deadline: **6 Dec 12:00 MSK** (repo link, public demo without auth, pitch deck). Defence from 14:35 MSK. All commits must be made during the hackathon.

## Stack
- TypeScript, Node ≥ 22 (ESM), npm workspaces. Tests: `vitest`. Lint/format: `prettier` defaults.
- DB: `node:sqlite` (built-in, no native deps), one file `data/regulyar.db`. All SQL in `apps/server/src/db/`.
- HTTP: `fastify`. Telegram: `grammy` (long polling locally, webhook in prod). Web: Vite + React + TypeScript.
- LLM: provider-agnostic adapter (`packages/ai`), OpenAI-compatible chat API; provider chosen by env (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`). Every AI function has a deterministic fallback so the demo works without a key.
- YooKassa: our own JSON-RPC client for `https://mcp.yookassa.ru/hackathon` (`packages/yookassa`). Token only from env, never logged.

## Layout and ownership
```
packages/core       domain types, consumption engine, budget rules, mandate state machine (pure, no I/O)
packages/yookassa   MCP client + payment service (create/charge/invoice/refund/receipts)
packages/ai         LLM adapter, prompts, fallbacks (product matching, intents, catalog cleanup)
apps/server         Fastify API, SQLite, scheduler, Telegram bot, wiring of all packages
apps/web            storefront Mini App, merchant cabinet, public demo page (/demo) for the jury
apps/mcp            our MCP server for buyer AI agents (stretch goal)
scripts/            seed demo data (real test payments via MCP), utilities
docs/               concept, research, pitch materials
```
A session edits only its own directory. Changes to `packages/core/src/types.ts` (the contract below) go through the coordinator.

## Domain contract (packages/core/src/types.ts)
- `Shop { id, name, category: 'pets'|'water'|'coffee'|'supplements'|'other', taxSystemCode, vatCode, mcpToken (encrypted at rest), inviteCode, stockMode: 'auto'|'manual', createdAt }`
- `Product { id, shopId, sku, title, normalizedKey, packSize: {value, unit:'kg'|'l'|'pcs'|'g'}|null, price (kopecks, int), inStock, category }`
- `Buyer { id, telegramId|null, name, contact {email|phone} — required for 54-FZ receipt, createdAt }`
- `Membership { buyerId, shopId, joinedAt }` — buyer sees only shops he joined via invite.
- `Purchase { id, shopId, buyerId, paymentId, items: [{productId, qty, price}], total, paidAt, source: 'storefront'|'mandate'|'import' }`
- `Mandate` (поручение) `{ id, shopId, buyerId, items: [{productId, qty}], budgetPerOrder, budgetPerMonth (kopecks), paymentMethodId, status: 'proposed'|'active'|'paused'|'cancelled', autoConfirm: false (opt-in only), nextOrderAt, createdAt }`
- `ConsumptionEstimate { buyerId, productKey, unitsPerDay, confidence 0..1, basedOn: number (purchases), updatedAt }`
- `Order { id, mandateId|null, shopId, buyerId, items, total, status: 'scheduled'|'reminded'|'confirmed'|'stock_confirmed'|'paid'|'invoiced'|'delivering'|'delivered'|'skipped'|'cancelled'|'refunded'|'failed', scheduledFor, paymentId|null, invoiceId|null, refundId|null, receiptStatus|null }`
- `EventLog { id, at, actor: 'agent'|'buyer'|'shop'|'system', type, payload }` — every agent decision and every money action is logged (audit trail for the demo).

Money is always integer kopecks in code; convert to "1234.00" strings only at the YooKassa boundary.

## Core rules (deterministic, packages/core)
1. **Consumption:** units per day per product key from purchase history, quantity-weighted (2 packs at once = 2× units), exponentially smoothed; needs ≥ 2 purchases (or a shop-provided typical rate). Next run-out = last purchase + units bought / unitsPerDay. Order is scheduled with a safety buffer (deliver before run-out).
2. **Offer:** after the 2nd purchase of the same product key → propose a mandate; text explains the calculation.
3. **Reminder:** 3 days before `nextOrderAt` → message with items and total, buttons `Подтверждаю` / `Раньше` / `Перенести` / `Пропустить` (+ `Поправить корзину`).
4. **Answers update consumption:** `Раньше` → rate up; `Перенести`/`Пропустить` → rate down; free text → AI intent → same actions.
5. **Charge:** only after `Подтверждаю` (or `autoConfirm` opted in by the buyer). No answer → no charge, offer next slot; second silence → skip cycle.
6. **Budget:** order total ≤ budgetPerOrder AND month-to-date + total ≤ budgetPerMonth → charge saved method. Otherwise → `create_invoice` payment link (buyer may choose instalments there). The AI never decides amounts.
7. **Stock:** `stockMode='auto'` → confirmed automatically (stub adapter for МойСклад); `manual` → shop confirms in bot; not confirmed by deadline → cancel, no charge.
8. **Substitution:** product out of stock → AI proposes a substitute; next date recalculated by pack size.
9. **Failed charge:** retry once; then message with decline reason + `Повторить` / `Другая карта`.
10. **Cancel / short delivery:** partial `create_refund` with receipt; cancel mandate in one message, saved method no longer used.

## YooKassa MCP (packages/yookassa)
Tools: `create_payment`, `get_payment`, `get_payments`, `create_invoice`, `get_invoice`, `create_refund`, `get_refund`, `get_refunds`, `get_receipts`. Stateless JSON-RPC POST, `Authorization: Bearer`, `Accept: application/json, text/event-stream`. No `metadata` in `create_payment`, no buyer contact in receipts → we keep our own payment↔buyer log. Receipt is mandatory (test shop has receipt mode on): `customer.email|phone`, items with `vat_code`, `payment_subject`, `payment_mode`, `measure: piece`, `internet: true`, `tax_system_code`. Receipt status is `pending` right after creation — poll `get_receipts`. Verified: save method → repeat charge by `payment_method_id` succeeds without buyer interaction.

## AI (packages/ai)
Functions, each with a deterministic fallback and unit tests:
- `normalizeProducts(titles[]) → groups` (same product under different names; pack size extraction)
- `classifyPurchase(history) → regular|one_off|gift`
- `parseReply(text, context) → {intent: confirm|earlier|postpone|skip|edit_cart|cancel_mandate|refund|other, args}`
- `explainOffer(estimate) → text` (Russian, short)
- `cleanCatalog(rawRows) → Product[]` (categories, descriptions, pack size, receipt fields)
- `suggestSubstitute(product, catalog) → product + recalculated interval`
Prompts in Russian, outputs strict JSON, validated with `zod`.

## API (apps/server, JSON over HTTP)
- `POST /api/shops` (create: name, category, token, price list) → shop + invite link
- `POST /api/shops/:id/catalog` (upload CSV/XLSX rows) → products
- `GET  /api/shops/:id/dashboard` → buyers with regular demand, upcoming orders, forecast revenue (next 30 days)
- `POST /api/join/:inviteCode` (buyer) · `GET /api/buyers/:id/shops` · `GET /api/shops/:id/products`
- `POST /api/orders` (storefront checkout → create_payment with save) · `POST /api/orders/:id/action` (confirm|earlier|postpone|skip|cancel)
- `POST /api/mandates/:id/...` (accept|pause|cancel|edit)
- `GET  /api/demo/*` — public, read-only demo endpoints for the jury page (timeline of events, before/after metrics)
- `POST /api/demo/simulate` — fast-forward time for the demo (dev/demo flag only)

## Environment
`.env` (never committed): `YOOKASSA_MCP_URL`, `YOOKASSA_MCP_TOKEN`, `YOOKASSA_SHOP_ID`, `TELEGRAM_BOT_TOKEN`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `APP_SECRET` (encrypts shop tokens), `PUBLIC_URL`. `.env.example` lists them.

## Definition of done for the demo
1. Shop connects (token + price list) → storefront + invite link.
2. Buyer joins via link, makes 2 purchases (seeded real test payments) → agent proposes a mandate with explained interval and budget.
3. Reminder → `Раньше` → interval recalculated.
4. `Подтверждаю` → stock auto-confirmed → repeat charge by saved method → receipt shown (`get_receipts`).
5. Over budget → invoice link; out of stock → substitute with new date; failed charge → retry; cancel → refund with receipt.
6. Second shop (water) connected in 30 s.
7. Merchant dashboard: forecast demand and revenue. Public `/demo` page with event timeline and before/after numbers.
