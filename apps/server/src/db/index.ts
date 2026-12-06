import type { SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';

// require() instead of import: vitest 2 (vite 5) does not know the node:sqlite builtin.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

// Append-only: never edit an applied migration, add a new entry instead.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE shops (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    tax_system_code INTEGER NOT NULL DEFAULT 1,
    vat_code INTEGER NOT NULL DEFAULT 1,
    mcp_token TEXT NOT NULL DEFAULT '',
    invite_code TEXT NOT NULL UNIQUE,
    stock_mode TEXT NOT NULL DEFAULT 'auto',
    owner_telegram_id INTEGER,
    admin_token_hash TEXT NOT NULL DEFAULT '',
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE products (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL REFERENCES shops(id),
    sku TEXT NOT NULL,
    title TEXT NOT NULL,
    normalized_key TEXT NOT NULL,
    pack_size TEXT,
    price INTEGER NOT NULL,
    in_stock INTEGER NOT NULL DEFAULT 1,
    category TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    payment_subject TEXT NOT NULL DEFAULT 'commodity',
    vat_code INTEGER,
    UNIQUE (shop_id, sku)
  );
  CREATE TABLE buyers (
    id TEXT PRIMARY KEY,
    telegram_id INTEGER UNIQUE,
    name TEXT NOT NULL,
    contact TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );
  -- the saved payment method belongs to the shop account, so it lives on the membership
  CREATE TABLE memberships (
    buyer_id TEXT NOT NULL REFERENCES buyers(id),
    shop_id TEXT NOT NULL REFERENCES shops(id),
    joined_at TEXT NOT NULL,
    payment_method_id TEXT,
    PRIMARY KEY (buyer_id, shop_id)
  );
  CREATE TABLE purchases (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL,
    buyer_id TEXT NOT NULL,
    payment_id TEXT,
    items TEXT NOT NULL,
    total INTEGER NOT NULL,
    paid_at TEXT NOT NULL,
    source TEXT NOT NULL
  );
  CREATE INDEX purchases_buyer ON purchases (buyer_id, shop_id, paid_at);
  CREATE TABLE mandates (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL,
    buyer_id TEXT NOT NULL,
    product_key TEXT NOT NULL,
    items TEXT NOT NULL,
    budget_per_order INTEGER NOT NULL,
    budget_per_month INTEGER NOT NULL,
    payment_method_id TEXT,
    status TEXT NOT NULL,
    auto_confirm INTEGER NOT NULL DEFAULT 0,
    next_order_at TEXT,
    interval_days REAL NOT NULL,
    explanation TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE estimates (
    buyer_id TEXT NOT NULL,
    shop_id TEXT NOT NULL,
    product_key TEXT NOT NULL,
    units_per_day REAL NOT NULL,
    confidence REAL NOT NULL,
    based_on INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (buyer_id, shop_id, product_key)
  );
  CREATE TABLE orders (
    id TEXT PRIMARY KEY,
    mandate_id TEXT,
    shop_id TEXT NOT NULL,
    buyer_id TEXT NOT NULL,
    items TEXT NOT NULL,
    total INTEGER NOT NULL,
    status TEXT NOT NULL,
    scheduled_for TEXT NOT NULL,
    payment_id TEXT,
    invoice_id TEXT,
    refund_id TEXT,
    receipt_status TEXT,
    charge_ref TEXT,
    charge_started_at TEXT,
    reminded_at TEXT,
    stock_deadline_at TEXT,
    missed_reminders INTEGER NOT NULL DEFAULT 0,
    charge_attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT,
    fail_reason TEXT,
    confirmation_url TEXT,
    return_url TEXT,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (mandate_id, scheduled_for)
  );
  CREATE INDEX orders_status ON orders (status);
  -- MCP payments carry no metadata: this is our payment <-> buyer/order link.
  CREATE TABLE payments (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL, -- initial | repeat | invoice | refund
    shop_id TEXT NOT NULL,
    buyer_id TEXT NOT NULL,
    order_id TEXT,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL,
    charge_ref TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE events (
    id TEXT PRIMARY KEY,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    shop_id TEXT,
    buyer_id TEXT,
    order_id TEXT
  );
  CREATE INDEX events_at ON events (at);
  `,
  // a deleted product that is referenced by history stays, hidden from the storefront
  `ALTER TABLE products ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;`,
  // the price-list title before the AI tidied it («было: …» on the storefront editor)
  `ALTER TABLE products ADD COLUMN source_title TEXT;`,
  `CREATE TABLE ai_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, created_at TEXT NOT NULL);`,
  `ALTER TABLE products ADD COLUMN image_url TEXT;`,
];

export type Db = ReturnType<typeof openDb>;

export function openDb(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  raw.exec('CREATE TABLE IF NOT EXISTS migrations (id INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const applied = new Set(
    (raw.prepare('SELECT id FROM migrations').all() as { id: number }[]).map((r) => r.id),
  );
  MIGRATIONS.forEach((sql, i) => {
    if (applied.has(i + 1)) return;
    raw.exec('BEGIN');
    raw.exec(sql);
    raw.prepare('INSERT INTO migrations (id, applied_at) VALUES (?, ?)').run(i + 1, new Date().toISOString());
    raw.exec('COMMIT');
  });
  return {
    raw,
    get<T>(sql: string, ...args: SQLInputValue[]): T | undefined {
      return raw.prepare(sql).get(...args) as T | undefined;
    },
    all<T>(sql: string, ...args: SQLInputValue[]): T[] {
      return raw.prepare(sql).all(...args) as T[];
    },
    run(sql: string, ...args: SQLInputValue[]) {
      return raw.prepare(sql).run(...args);
    },
    tx<T>(fn: () => T): T {
      raw.exec('BEGIN');
      try {
        const r = fn();
        raw.exec('COMMIT');
        return r;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
