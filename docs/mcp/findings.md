# YooKassa hackathon MCP — probe results (2026-12-05)

- Endpoint `https://mcp.yookassa.ru/hackathon`, JSON-RPC over HTTP POST, `Authorization: Bearer <token>`, `Accept: application/json, text/event-stream`. Stateless: no `Mcp-Session-Id`, plain JSON responses.
- Tools (full schemas in `tools-list.json`): `create_payment`, `get_payment`, `get_payments`, `create_invoice`, `get_invoice`, `create_refund`, `get_refunds`, `get_refund`, `get_receipts`. Note: list tools are `get_payments` / `get_refunds` (docs say `get_payments_list` / `get_refunds_list`).
- `create_payment` inputs: `amount`, `description`, `receipt`, `save_payment_method` (`required` | `optional`), `payment_method_id`, `gateway_id`. **No `metadata`** — we cannot tag payments with our customer/order id via MCP.
- `get_payment` output: `id`, `status`, `amount`, `description`, `created_at`, `confirmation_url`, `payment_method` (type string), `payment_method_id` (saved method).
- `get_receipts` output: per receipt `payment_id` / `refund_id`, `type`, `status`, fiscal fields, `items[]` (description, amount, quantity, vat_code, payment_subject, payment_mode, marking). **No `customer` (email/phone) in the response.**
- Test shop 1550231 is empty (`get_payments` and `get_receipts` return `[]`).

## Consequences for the product
- Buyer identity is NOT available from MCP history. Grouping options:
  1. `payment_method_id` — exact for buyers with a saved card (all mandate buyers).
  2. Our own journal: every order created through our service stores buyer ↔ payment_id.
  3. For history before connection: merchant's order export (CMS/CRM CSV with email/phone + payment id) joined with `get_receipts` items by `payment_id`.
- Product-level history comes from `get_receipts` items (names, prices, quantities) — the LLM normalizes names across receipts.
- Demo data must be seeded by us (first payment per test buyer via hosted page with a published test card, then recurring charges via `payment_method_id`).
