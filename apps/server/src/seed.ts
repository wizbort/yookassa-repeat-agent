// Offline demo data: two shops, four buyers, purchase history relative to "now".
// If scripts/seed-output.json exists (real test payments made via MCP), its payment ids,
// saved payment methods and intended purchase dates replace the stub ones.
import { existsSync, readFileSync } from 'node:fs';
import type { PackSize } from '@regulyar/core';
import { logEvent, nowIso, type Ctx } from './ctx.ts';
import { insert, newId, one, savePaymentMethod, type MandateRow, type ProductRow } from './db/repo.ts';
import { maybeOffer, recordPurchase } from './orders.ts';
import { encrypt, addDays } from './util.ts';

type P = [sku: string, title: string, key: string, pack: PackSize | null, rub: number, category: string, inStock?: boolean];

const SHOPS = {
  pets: {
    name: 'Хвост и Миска',
    category: 'pets' as const,
    inviteCode: 'hvost',
    stockMode: 'auto' as const,
    products: [
      ['CAT-DRY-2', 'Корм сухой для кошек, индейка, 2 кг', 'cat-dry-turkey', { value: 2, unit: 'kg' }, 2490, 'Корм для кошек'],
      ['CAT-DRY-4', 'Корм сухой для кошек, индейка, 4 кг', 'cat-dry-turkey', { value: 4, unit: 'kg' }, 4990, 'Корм для кошек'],
      ['CAT-WET-24', 'Влажный корм для кошек, 24 пауча по 85 г', 'cat-wet', { value: 24, unit: 'pcs' }, 1560, 'Корм для кошек'],
      ['LITTER-10', 'Наполнитель древесный, 10 л', 'litter-wood', { value: 10, unit: 'l' }, 890, 'Наполнители'],
      ['DOG-DRY-12', 'Корм для собак средних пород, 12 кг', 'dog-dry-medium', { value: 12, unit: 'kg' }, 6900, 'Корм для собак', false],
      ['DOG-DRY-15', 'Корм для собак средних пород, 15 кг', 'dog-dry-medium', { value: 15, unit: 'kg' }, 8490, 'Корм для собак'],
      ['TOY-MOUSE', 'Игрушка «Мышь» с кошачьей мятой', 'toy-mouse', null, 290, 'Игрушки'],
    ] as P[],
  },
  water: {
    name: 'Родник 19',
    category: 'water' as const,
    inviteCode: 'rodnik',
    stockMode: 'manual' as const,
    products: [
      ['W-19', 'Вода питьевая, бутыль 19 л', 'water-19', { value: 19, unit: 'l' }, 450, 'Вода'],
      ['W-5', 'Вода питьевая, 5 л', 'water-5', { value: 5, unit: 'l' }, 190, 'Вода'],
      ['PUMP', 'Помпа механическая для бутыли', 'pump', null, 590, 'Аксессуары'],
      ['CUPS', 'Стаканчики, 100 шт', 'cups', { value: 100, unit: 'pcs' }, 250, 'Аксессуары'],
    ] as P[],
  },
};

type BuyerSeed = {
  key: string;
  name: string;
  contact: { email?: string; phone?: string };
  shop: keyof typeof SHOPS;
  pm: string;
  /** [sku, qty, daysAgo] */
  purchases: [string, number, number][];
  mandate?: { budgetPerOrder: number; budgetPerMonth: number; inDays: number; intervalDays: number };
};

const BUYERS: BuyerSeed[] = [
  // two purchases of the same food → the agent proposes a mandate (demo step 2)
  { key: 'anna', name: 'Анна', contact: { email: 'anna@example.com' }, shop: 'pets', pm: 'pm_demo_anna', purchases: [['CAT-DRY-2', 1, 45], ['CAT-DRY-2', 1, 20]] },
  // active mandate, the card declines → retry, then «Повторить / Другая карта»
  { key: 'maria', name: 'Мария', contact: { email: 'maria@example.com' }, shop: 'pets', pm: 'pm_fail_maria', purchases: [['LITTER-10', 2, 40], ['LITTER-10', 2, 20]], mandate: { budgetPerOrder: 300000, budgetPerMonth: 600000, inDays: 4, intervalDays: 20 } },
  // the 12 kg bag is out of stock → 15 kg substitute, over the order budget → invoice link
  { key: 'irina', name: 'Ирина', contact: { email: 'irina@example.com' }, shop: 'pets', pm: 'pm_demo_irina', purchases: [['DOG-DRY-12', 1, 80], ['DOG-DRY-12', 1, 38]], mandate: { budgetPerOrder: 750000, budgetPerMonth: 1500000, inDays: 5, intervalDays: 42 } },
  // water shop without inventory sync → manual stock confirmation
  { key: 'oleg', name: 'Олег', contact: { phone: '+79990000001' }, shop: 'water', pm: 'pm_demo_oleg', purchases: [['W-19', 2, 30], ['W-19', 2, 16]], mandate: { budgetPerOrder: 150000, budgetPerMonth: 400000, inDays: 4, intervalDays: 14 } },
];

interface SeedOutputEntry {
  buyer?: string;
  email?: string;
  sku?: string;
  qty?: number;
  paymentId?: string;
  paymentMethodId?: string;
  paidAt?: string;
  intendedPaidAt?: string;
  daysAgo?: number;
}

export function readSeedOutput(path: string): SeedOutputEntry[] {
  if (!existsSync(path)) return [];
  try {
    const j = JSON.parse(readFileSync(path, 'utf8'));
    const list = Array.isArray(j) ? j : (j.purchases ?? j.payments ?? []);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export async function seedDemo(ctx: Ctx, seedOutput: SeedOutputEntry[] = []) {
  if (one(ctx.db, `SELECT id FROM shops WHERE invite_code = 'hvost'`)) return false;
  const now = nowIso(ctx);
  const shopIds: Record<string, string> = {};
  const bySku: Record<string, ProductRow> = {};
  for (const [k, s] of Object.entries(SHOPS)) {
    const id = newId('s');
    shopIds[k] = id;
    insert(ctx.db, 'shops', {
      id,
      name: s.name,
      category: s.category,
      taxSystemCode: 1,
      vatCode: 1,
      mcpToken: encrypt(ctx.config.defaultMcpToken, ctx.config.appSecret),
      inviteCode: s.inviteCode,
      stockMode: s.stockMode,
      ownerTelegramId: null,
      createdAt: addDays(now, -90),
    });
    for (const [sku, title, normalizedKey, packSize, rubles, category, inStock = true] of s.products) {
      const p: ProductRow = { id: newId('p'), shopId: id, sku, title, normalizedKey, packSize, price: rubles * 100, inStock, category, description: '' };
      insert(ctx.db, 'products', p);
      bySku[sku] = p;
    }
  }

  for (const b of BUYERS) {
    const real = seedOutput.filter((e) => e.buyer === b.key || (e.email && e.email === b.contact.email));
    const buyerId = newId('b');
    const shopId = shopIds[b.shop];
    insert(ctx.db, 'buyers', { id: buyerId, telegramId: null, name: b.name, contact: b.contact, createdAt: addDays(now, -100) });
    insert(ctx.db, 'memberships', { buyerId, shopId, joinedAt: addDays(now, -100) });
    const pm = real.find((e) => e.paymentMethodId)?.paymentMethodId ?? b.pm;
    savePaymentMethod(ctx.db, buyerId, shopId, pm, addDays(now, -60));
    const purchases = real.length
      ? real.map((e) => ({
          sku: e.sku ?? b.purchases[0][0],
          qty: e.qty ?? 1,
          at: e.intendedPaidAt ?? e.paidAt ?? addDays(now, -(e.daysAgo ?? 30)),
          paymentId: e.paymentId ?? newId('pay'),
        }))
      : b.purchases.map(([sku, qty, daysAgo]) => ({ sku, qty, at: addDays(now, -daysAgo), paymentId: newId('pay_demo_') }));
    for (const p of purchases.sort((x, y) => x.at.localeCompare(y.at))) {
      const prod = bySku[p.sku];
      if (!prod) continue;
      recordPurchase(ctx, { shopId, buyerId, paymentId: p.paymentId, items: [{ productId: prod.id, qty: p.qty, price: prod.price }], paidAt: p.at, source: 'import' });
      insert(ctx.db, 'payments_log', { id: p.paymentId, kind: 'payment', buyerId, shopId, orderId: null, amount: prod.price * p.qty, status: 'succeeded', paymentMethodId: pm, createdAt: p.at });
    }
    if (b.mandate) {
      const first = purchases[0];
      const m: MandateRow = {
        id: newId('m'),
        shopId,
        buyerId,
        items: [{ productId: bySku[first.sku].id, qty: first.qty }],
        budgetPerOrder: b.mandate.budgetPerOrder,
        budgetPerMonth: b.mandate.budgetPerMonth,
        paymentMethodId: pm,
        status: 'active',
        autoConfirm: false,
        nextOrderAt: addDays(now, b.mandate.inDays),
        intervalDays: b.mandate.intervalDays,
        explanation: '',
        createdAt: addDays(now, -15),
      };
      insert(ctx.db, 'mandates', m);
    } else {
      await maybeOffer(ctx, buyerId, shopId);
    }
  }
  logEvent(ctx, 'system', 'demo.seeded', { shops: Object.keys(SHOPS).length, buyers: BUYERS.length, realPayments: seedOutput.length });
  return true;
}
