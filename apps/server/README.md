# @regulyar/server

One Node process: Fastify API, SQLite (`node:sqlite`), scheduler, and the Telegram bot (grammY, long polling). It uses `@regulyar/core` (pure rules), `@regulyar/yookassa` (MCP client) and `@regulyar/ai` (LLM with fallbacks).

## Run

```bash
npm install
npm run build -w @regulyar/core && npm run build -w @regulyar/yookassa && npm run build -w @regulyar/ai
DEMO_MODE=1 npm run dev -w apps/server    # reads ../../.env if present; http://localhost:3000
npm test -w apps/server
```

With no `.env` it still runs: the YooKassa client is an in-memory stub, the AI uses deterministic fallbacks, the bot is off. The demo shop «Хвост и Миска» is seeded on first start. The log prints the cabinet link and its key.

## Environment

| Variable | Meaning |
|---|---|
| `APP_SECRET` | Encrypts shop tokens (AES-256-GCM) and signs buyer links. **Set it in production.** |
| `PUBLIC_URL` | Where the web app lives. Used for links in messages and Mini App buttons (https → `web_app` button). |
| `API_PUBLIC_URL` | Public URL of this API, if it differs from `PUBLIC_URL`. Used by the stub's offline payment page. |
| `YOOKASSA_MCP_URL`, `YOOKASSA_MCP_TOKEN` | Demo shops use this token. Without it, all payments go to the offline stub. |
| `YOOKASSA_OFFLINE=1` | Forces the stub even when a token exists. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` | Bot on, using long polling. The username is read from Telegram when not set. |
| `TELEGRAM_SHOP_BOT_TOKEN`, `TELEGRAM_SHOP_BOT_USERNAME` | Separate bot for shop owners: connect a shop, /dashboard, stock confirmation, new mandates, failed charges. Same process, long polling. |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | OpenAI-compatible LLM for `@regulyar/ai`. |
| `AI_OFFER_TIMEOUT_MS`, `AI_CATALOG_TIMEOUT_MS`, `AI_CATALOG_NAMES_TIMEOUT_MS` | How long to wait for the LLM (offer text, price-list cleanup, product names) before the code fallback. Defaults: 15000, 25000, 20000. There is one retry. LLM answers are cached by content in `ai_cache`, including late ones. |
| `DEMO_AI_DELAY_MS` | DEMO_MODE: pause before serving the recorded offer text. Default 5000. |
| `DEMO_MODE=1` | Enables `POST /api/demo/simulate` and `GET /api/demo/buyers`. |
| `SIMULATE_COOLDOWN_SEC` | Rate limit for simulate. Default 60. |
| `SEED=0` / `SEED_WATER=1` | `SEED=0` skips the demo seed. `SEED_WATER=1` also seeds «Родник 19» at start. |
| `SEED_OUTPUT` | Real test-payment history. Default `scripts/seed-output.json`, written by `scripts/seed-demo.ts`. |
| `DB_PATH`, `PORT`, `HOST`, `TICK_MS` | Defaults: `data/regulyar.db`, `3000`, `0.0.0.0`, `30000`. |

## How it works

- **Mandate cycle** (`flow.ts`, `money.ts`, `scheduler.ts`):
  1. A purchase recomputes consumption, and the 2nd restock of a product key triggers an offer.
  2. Once the buyer accepts, an order is planned. The reminder goes out 3 days before delivery. An overdue reminder is sent at once, and delivery moves to now + 3 days.
  3. Answers go through `core.applyReminderAction`. Silence goes through `core.applyNoAnswer`: the first silence gets one more slot, the second skips the cycle, and nothing is charged either way.
  4. Stock is confirmed automatically (МойСклад stub) or by the shop within 12 h. Without that confirmation the order is cancelled and counted as lost revenue.
  5. `core.decideCharge` returns a charge, an invoice link or a hold.
- **No double charge.** A conditional `UPDATE … SET status='charging', charge_ref='R-<order>-<n>'` comes before `create_payment`, and the `chargeRef` goes into the payment description. Orders stuck in `charging` are reconciled with `findPaymentByChargeRef`. With no trace after 5 minutes, the attempt counts as failed.
- **Failed charge.** One automatic retry after 60 min. After that the buyer gets the reason and two buttons: «Повторить» or «Другая карта» (a hosted page that saves the new method).
- **Payment ↔ buyer log.** The `payments` table records each payment with its kind: initial, repeat, invoice or refund. MCP payments carry no metadata, so this table is the only link.
- **Real vs simulated.** Saved methods `pm_…` (offline seed) and stub ids `sim-…` always go to the stub, even when a real token exists. The demo timeline marks them `real: false`.
- **Audit trail.** Every agent decision, money action and MCP call goes to `events`, with a Russian `payload.title`. Tokens, contacts and payment method ids never go there.

## Auth

- **Buyer.** Either Telegram Mini App `X-Telegram-Init-Data`, checked by HMAC with the bot token (age ≤ 24 h), or `Authorization: Bearer <link token>`. The link token is `buyerId.exp.hmac(APP_SECRET)`, comes from join, and is in the bot's web links (`/s/<invite>?t=…`). The buyer is never taken from the request body.
- **Shop cabinet.** `Authorization: Bearer <adminToken>`. `POST /api/shops` returns the admin token once, and only its SHA-256 is stored.
- **Bot buttons.** The tapping Telegram user must be the order's buyer, or the owner of the shop for stock buttons.

## API

All money is in integer kopecks. Errors come as `{ "error": "русский текст" }`.

| Route | Auth | Result |
|---|---|---|
| `POST /api/shops` `{name, category, token, priceList?, stockMode?}` | — | `{shop, inviteUrl, adminToken, catalog?}`. The token is checked with `get_payments{limit:1}` before saving. |
| `GET /api/shops/:id` · `GET /api/shops/:id/products` · `GET /api/shops/:id/qr` | — | Public shop info, products, PNG QR of the invite link. |
| `POST /api/shops/:id/catalog` `{rows}` | admin | `{products, warnings:[{row,message}]}` via `ai.cleanCatalog` |
| `GET /api/shops/:id/dashboard` | admin | `{shop, regularBuyers, upcomingOrders, forecast[30 days], forecastRevenue, forecastDemand, pendingStock, events, lostByStockTimeout}` |
| `POST /api/orders/:id/stock` `{available?}` | admin | The shop confirms or declines stock. |
| `GET /api/join/:code` | — | Public shop info. |
| `POST /api/join/:code` `{name, contact:{email}\|{phone}, telegramInitData?}` | optional buyer | `{buyer, shop, token}` |
| `GET /api/buyers/me` · `POST /api/buyers/me/contact` | buyer | Profile; contact for the 54-FZ receipt. |
| `GET /api/buyers/me/shops` · `/mandates` · `/orders` | buyer | `ShopPublic[]`, `MandateView[]`, orders. |
| `GET /api/buyers/me/inbox` | buyer | The bot's messages and buttons, for buyers without Telegram. |
| `POST /api/actions` `{data}` | buyer | Presses a button (same `o:/m:` data as in Telegram) → `{message}`. |
| `POST /api/buyers/me/reply` `{text}` | buyer | Free text → `ai.parseReply` → same actions → `{message}`. |
| `POST /api/orders` `{shopId, items, returnUrl}` | buyer | `{orderId, paymentId, confirmationUrl}`: storefront checkout that saves the payment method. |
| `GET /api/orders/:id` · `POST /api/orders/:id/action` `{action, days?, amount?}` | buyer | `{order, mandate?, message}`. Actions: confirm, earlier, postpone, skip, edit_cart, cancel, cancel_mandate, refund, retry, new_card. |
| `GET /api/mandates/:id` · `POST /api/mandates/:id/{accept\|pause\|resume\|cancel\|decline\|edit}` | buyer | `MandateView`. Pause toggles. Edit takes `{items?, budgetPerOrder?, budgetPerMonth?, autoConfirm?}`. |
| `GET /api/demo/timeline` | — | `{now, events: DemoEvent[]}` with DoD `step`, `title`, `real`, `mcp`. Demo shops only. |
| `GET /api/demo/metrics` · `/dashboard?shop=hvost\|rodnik` · `/shops` | — | Before/after (5 steps, 11 fields → 1 tap), MCP counters, masked dashboards. |
| `GET /api/demo/buyers` | DEMO_MODE | Web links that open the app as each demo buyer. |
| `POST /api/demo/simulate` `{action:'advance', days}\|{action:'connect_second_shop'}\|{action:'reset'}` | DEMO_MODE, 1/min | Moves the virtual clock in 6 h steps and runs the scheduler at each step → timeline. |
| `GET /api/demo/stub-pay/:id` | — | Offline stub's payment page: marks the payment paid and redirects to `returnUrl?paid=<orderId>`. |
| `GET /api/health` | — | Status, LLM on/off, bot username. |

## Bot

- **Buyer.** `/start <inviteCode>` joins a shop and asks once for an email or phone (needed for the receipt). The menu has «Мои магазины» (storefront as a Mini App, plus a browser link) and «Мои поручения» (pause, budget, cancel). Buyers get offers, reminders with 5 buttons and failed-charge buttons. Free text is understood by `ai.parseReply`.
- **Shop owner (separate shop bot).** `/start` connects a shop in steps: name, category, YooKassa token (the message is deleted at once), stock mode, then a CSV price list or «демо». The owner gets the invite link, a QR code, the cabinet link and its key. `/dashboard` gives a summary. Stock confirmation comes as buttons.

## Demo AI fixtures

`src/demo-fixtures/ai.json` holds real LLM outputs recorded from a live run (model and date in its `note`). They cover the web demo's sample price lists (cleanup and names) and the tour offer text. In DEMO_MODE these are served by content hash, so the guided tour never calls the live LLM. Web-tour buyers whose offer has no fixture get the code text. Other price lists, Telegram buyers and non-demo mode use the live LLM.

To re-record:
1. Run the demo once with an LLM key.
2. `node src/demo-fixtures/record.ts <db> src/demo-fixtures/ai.json <model>`.
