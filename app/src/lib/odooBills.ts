/**
 * Vendor bills for purchase orders (Purchase + Invoicing): make Odoo's bill
 * from a received order, set the supplier's invoice number, attach their
 * invoice photo, and mark it paid through Odoo's own Register Payment wizard.
 * Odoo's rights apply on top of the app's role check, so a refusal is shown as Odoo says it.
 */
import type { OdooClient } from './odoo';

type Client = Pick<OdooClient, 'call'>;

export interface BillInfo {
  /** Odoo's "to invoice" state for the order: only a received order has something to bill. */
  canMake: boolean;
  bills: { id: number; name: string; ref: string; state: string; paid: boolean; totalCents: number }[];
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const cents = (v: unknown) => (typeof v === 'number' ? Math.round(v * 100) : 0);

/** The bills Odoo already has for an order, and whether a new one can be made (something received and not yet billed). */
export async function billInfo(c: Client, poId: number): Promise<BillInfo> {
  const [po] = (await c.call('purchase.order', 'read', [[poId]], { fields: ['invoice_status', 'invoice_ids'] })) as { invoice_status?: unknown; invoice_ids?: unknown }[];
  const ids = Array.isArray(po?.invoice_ids) ? (po!.invoice_ids as number[]) : [];
  const rows = ids.length ? ((await c.call('account.move', 'read', [ids], { fields: ['name', 'ref', 'state', 'payment_state', 'amount_total'] })) as Record<string, unknown>[]) : [];
  return {
    canMake: po?.invoice_status === 'to invoice',
    bills: rows.map((r) => ({ id: r.id as number, name: str(r.name) || 'Draft bill', ref: str(r.ref), state: str(r.state), paid: r.payment_state === 'paid' || r.payment_state === 'in_payment', totalCents: cents(r.amount_total) })),
  };
}

/** Odoo's "Create Bill" for the order. Returns the new bill's id. */
export async function makeBill(c: Client, poId: number): Promise<number> {
  const before = await billInfo(c, poId);
  if (!before.canMake) throw new Error('Nothing received on this order is waiting to be billed.');
  await c.call('purchase.order', 'action_create_invoice', [[poId]]);
  const after = await billInfo(c, poId);
  const known = new Set(before.bills.map((b) => b.id));
  const made = after.bills.find((b) => !known.has(b.id)) ?? after.bills[after.bills.length - 1];
  if (!made) throw new Error('Odoo did not make a bill.');
  return made.id;
}

/** The supplier's invoice number (and today's date, which Odoo needs to post a bill). */
export async function setBillRef(c: Client, billId: number, ref: string, today: string): Promise<void> {
  await c.call('account.move', 'write', [[billId], { ref: ref.trim() || false, invoice_date: today }]);
}

/** Attaches the supplier's invoice photo (base64 or a data URL) to the bill. */
export async function attachBillPhoto(c: Client, billId: number, data: string, name = 'Supplier invoice.jpg'): Promise<number> {
  const datas = data.replace(/^data:[^,]*,/, '');
  const ext = (name.split('.').pop() ?? 'jpg').toLowerCase();
  return (await c.call('ir.attachment', 'create', [{ name, type: 'binary', datas, res_model: 'account.move', res_id: billId, mimetype: ext === 'png' ? 'image/png' : 'image/jpeg' }])) as number;
}

/** Posts the bill (Odoo's Confirm) and pays it in full through Register Payment on the journal given. Returns once Odoo has made the payment. */
export async function payBill(c: Client, billId: number, journalId: number, today: string): Promise<void> {
  const [b] = (await c.call('account.move', 'read', [[billId]], { fields: ['state', 'payment_state', 'amount_residual'] })) as { state?: string; payment_state?: string; amount_residual?: number }[];
  if (b?.payment_state === 'paid' || b?.payment_state === 'in_payment') return;
  if (b?.state === 'draft') await c.call('account.move', 'action_post', [[billId]]);
  const context = { active_model: 'account.move', active_ids: [billId] };
  const wizard = (await c.call('account.payment.register', 'create', [{ payment_date: today, journal_id: journalId }], { context })) as number;
  await c.call('account.payment.register', 'action_create_payments', [[wizard]], { context });
}

/** The bank and cash journals a bill can be paid from. */
export async function payJournals(c: Client): Promise<{ id: number; name: string }[]> {
  const rows = (await c.call('account.journal', 'search_read', [[['type', 'in', ['bank', 'cash']]]], { fields: ['name'], order: 'id asc', limit: 20 })) as { id: number; name?: unknown }[];
  return rows.map((r) => ({ id: r.id, name: str(r.name) }));
}
