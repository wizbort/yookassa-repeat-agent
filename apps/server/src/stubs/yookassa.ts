// Offline stand-in for packages/yookassa. Shared in-process state so every client sees
// the same payments. Payment methods starting with "pm_fail" are declined (demo of a failed charge).
import { randomUUID } from 'node:crypto';
import type { InvoiceInfo, PaymentInfo, ReceiptInfo, ReceiptInput, YooKassaClient } from '../ports.ts';

const payments = new Map<string, PaymentInfo & { amount: number }>();
const invoices = new Map<string, InvoiceInfo>();
const receipts: ReceiptInfo[] = [];

/** Base for stub hosted pages (the server serves /api/demo/stub-pay/:id). */
export const stubConfig = { publicUrl: 'http://localhost:3000' };

function addReceipt(r: Omit<ReceiptInfo, 'id' | 'status'>) {
  // registration is asynchronous in YooKassa: pending first, succeeded on the next read
  receipts.push({ id: randomUUID(), status: 'pending', ...r });
}

export function stubPay(paymentId: string) {
  const p = payments.get(paymentId);
  if (!p || p.status !== 'pending') return false;
  p.status = 'succeeded';
  if (!p.paymentMethodId) p.paymentMethodId = 'pm_' + randomUUID();
  addReceipt({ type: 'payment', paymentId });
  return true;
}

export function stubPayInvoice(invoiceId: string) {
  const inv = invoices.get(invoiceId);
  if (!inv || inv.status !== 'pending') return false;
  inv.status = 'succeeded';
  inv.paymentId = randomUUID();
  payments.set(inv.paymentId, { id: inv.paymentId, status: 'succeeded', amount: 0 });
  addReceipt({ type: 'payment', paymentId: inv.paymentId });
  return true;
}

export function createStubYooKassa(): YooKassaClient {
  return {
    async createPayment(i) {
      const id = randomUUID();
      let p: PaymentInfo & { amount: number };
      if (i.paymentMethodId?.startsWith('pm_fail')) {
        p = { id, status: 'canceled', amount: i.amount, cancellationReason: 'insufficient_funds' };
      } else if (i.paymentMethodId) {
        p = { id, status: 'succeeded', amount: i.amount, paymentMethodId: i.paymentMethodId };
        addReceipt({ type: 'payment', paymentId: id });
      } else {
        p = { id, status: 'pending', amount: i.amount, confirmationUrl: `${stubConfig.publicUrl}/api/demo/stub-pay/${id}` };
      }
      payments.set(id, p);
      return { ...p };
    },
    async getPayment(id) {
      const p = payments.get(id);
      if (!p) throw new Error(`payment ${id} not found`);
      return { ...p };
    },
    async createInvoice(i) {
      const id = 'inv_' + randomUUID();
      const inv: InvoiceInfo = { id, status: 'pending', url: `${stubConfig.publicUrl}/api/demo/stub-pay/${id}` };
      invoices.set(id, inv);
      void i;
      return { ...inv };
    },
    async getInvoice(id) {
      const inv = invoices.get(id);
      if (!inv) throw new Error(`invoice ${id} not found`);
      return { ...inv };
    },
    async createRefund(i) {
      const id = randomUUID();
      addReceipt({ type: 'refund', paymentId: i.paymentId, refundId: id });
      return { id, status: 'succeeded' };
    },
    async getReceipts(q) {
      const found = receipts.filter((r) => (q.paymentId ? r.paymentId === q.paymentId : true) && (q.refundId ? r.refundId === q.refundId : true));
      const out = found.map((r) => ({ ...r }));
      for (const r of found) r.status = 'succeeded';
      return out;
    },
  };
}

export function buildStubReceipt(i: ReceiptInput) {
  return {
    customer: i.contact.email ? { email: i.contact.email } : { phone: i.contact.phone },
    tax_system_code: i.taxSystemCode,
    items: i.items.map((x) => ({
      description: x.title.slice(0, 128),
      quantity: x.qty.toFixed(2),
      amount: { value: (x.price / 100).toFixed(2), currency: 'RUB' },
      vat_code: i.vatCode,
      payment_subject: 'commodity',
      payment_mode: 'full_payment',
      measure: 'piece',
    })),
    internet: true,
  };
}
