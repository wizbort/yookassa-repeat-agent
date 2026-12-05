// Offline stand-in for the YooKassa MCP client (same interface as @regulyar/yookassa).
// Shared in-process state, so every client instance sees the same payments.
// Ids start with "sim-". Saved methods starting with "pm_fail" are declined (failed-charge demo, labelled simulated).
import { randomUUID } from 'node:crypto';
import type { FiscalReceipt, Invoice, Payment, Refund, YooKassaClient } from '@regulyar/yookassa';

type StubPayment = Payment & { cancellationReason?: string };
const payments = new Map<string, StubPayment>();
const invoices = new Map<string, Invoice>();
const refunds = new Map<string, Refund>();
const receipts: FiscalReceipt[] = [];

/** Base URL of this server, for the stub hosted page (/api/demo/stub-pay/:id). */
export const stubConfig = { apiUrl: 'http://localhost:3000' };

const now = () => new Date().toISOString();

function addReceipt(r: Pick<FiscalReceipt, 'type' | 'paymentId' | 'refundId'>) {
  // like YooKassa: pending right after creation, registered on a later read
  receipts.push({ id: `stub-${randomUUID()}`, status: 'pending', items: [], ...r });
}

export function stubPay(paymentId: string) {
  const p = payments.get(paymentId);
  if (!p || p.status !== 'pending') return false;
  p.status = 'succeeded';
  p.paymentMethodId ??= `pm_${randomUUID()}`;
  addReceipt({ type: 'payment', paymentId });
  return true;
}

export function stubPayInvoice(invoiceId: string) {
  const inv = invoices.get(invoiceId);
  if (!inv || inv.status !== 'pending') return false;
  const id = `sim-${randomUUID()}`;
  payments.set(id, { id, status: 'succeeded', amount: inv.amount, createdAt: now() });
  inv.status = 'succeeded';
  inv.payment = { id, status: 'succeeded' };
  addReceipt({ type: 'payment', paymentId: id });
  return true;
}

const page = <T>(items: T[]) => ({ items });

export function createStubYooKassa(): YooKassaClient {
  const client = {
    async createPayment(p: { amount: number; description: string; paymentMethodId?: string }) {
      const id = `sim-${randomUUID()}`;
      const base = { id, amount: p.amount, description: p.description, createdAt: now() };
      let pay: StubPayment;
      if (p.paymentMethodId?.startsWith('pm_fail')) pay = { ...base, status: 'canceled', cancellationReason: 'insufficient_funds' };
      else if (p.paymentMethodId) {
        pay = { ...base, status: 'succeeded', paymentMethodId: p.paymentMethodId };
        addReceipt({ type: 'payment', paymentId: id });
      } else pay = { ...base, status: 'pending', confirmationUrl: `${stubConfig.apiUrl}/api/demo/stub-pay/${id}` };
      payments.set(id, pay);
      return { ...pay };
    },
    async getPayment(id: string) {
      const p = payments.get(id);
      if (!p) throw new Error(`payment ${id} not found`);
      return { ...p };
    },
    async getPayments(f: { createdAtGte?: string } = {}) {
      return page([...payments.values()].filter((p) => !f.createdAtGte || p.createdAt >= f.createdAtGte).map((p) => ({ ...p })));
    },
    async createInvoice(p: { amount: number }) {
      const id = `sim-inv-${randomUUID()}`;
      const inv: Invoice = { id, status: 'pending', amount: p.amount, url: `${stubConfig.apiUrl}/api/demo/stub-pay/${id}` };
      invoices.set(id, inv);
      return { ...inv };
    },
    async getInvoice(id: string) {
      const inv = invoices.get(id);
      if (!inv) throw new Error(`invoice ${id} not found`);
      return { ...inv };
    },
    async createRefund(p: { paymentId: string; amount: number }) {
      const r: Refund = { id: `sim-${randomUUID()}`, paymentId: p.paymentId, status: 'succeeded', amount: p.amount, createdAt: now() };
      refunds.set(r.id, r);
      addReceipt({ type: 'refund', paymentId: p.paymentId, refundId: r.id });
      return { ...r };
    },
    async getRefund(id: string) {
      const r = refunds.get(id);
      if (!r) throw new Error(`refund ${id} not found`);
      return { ...r };
    },
    async getRefunds() {
      return page([...refunds.values()]);
    },
    async getReceipts(q: { paymentId?: string; refundId?: string } = {}) {
      const found = receipts.filter((r) => (q.refundId ? r.refundId === q.refundId : r.paymentId === q.paymentId && r.type === 'payment'));
      const out = found.map((r) => ({ ...r }));
      for (const r of found) r.status = 'succeeded';
      return page(out);
    },
  };
  return client as unknown as YooKassaClient;
}
