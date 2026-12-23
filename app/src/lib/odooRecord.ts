/**
 * What an Odoo quotation or invoice has besides its lines: dates and terms,
 * payments, the jobs and quote it ties to, and the buttons Odoo offers on it
 * (confirm, create the invoice, cancel). Every read is best effort: an Odoo
 * without a field or app just shows less. Kept free of React; the client is
 * passed in, so tests use a fake.
 */
import { odooTime } from './odoo';
import type { OdooClient } from './odoo';
import { invoiceStatus, type OdooRecordDetail, type RecordModel } from './odooLists';
import { linkInvoiceToJob, postMove } from './odooSales';

type Client = Pick<OdooClient, 'call'>;

export interface RecordPayment {
  id: number;
  at?: number;
  /** Cents. */
  amount: number;
  /** "Cash", "Bank", "Venmo": the journal the payment went in. */
  method: string;
}

export interface LinkedRecord {
  id: number;
  name: string;
  /** Words for a status chip. */
  status: string;
  warn?: boolean;
  total?: number;
}

export interface RecordExtras {
  terms?: string;
  salesperson?: string;
  origin?: string;
  /** Quotations only: when the offer ends. */
  expires?: number;
  template?: string;
  /** Quotations only: who signed it, and when. */
  signedBy?: string;
  signedAt?: number;
  /** Notes or terms text, as plain words. */
  note?: string;
  /** Tax names per line id ("Sales tax"). */
  taxByLine: Record<number, string>;
  payments: RecordPayment[];
  jobs: LinkedRecord[];
  /** An invoice: the quotation it came from. */
  quote?: LinkedRecord;
  /** A quotation: the invoices made from it. */
  invoices: LinkedRecord[];
  /** Raw Odoo state, for deciding which buttons to show. */
  state: string;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const m2oName = (v: unknown) => (Array.isArray(v) ? str(v[1]) : '');
const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : []);
const cents = (v: unknown) => (typeof v === 'number' ? Math.round(v * 100) : 0);
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
const plain = (html: unknown) =>
  str(html)
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** Reads with the wanted fields; if this Odoo lacks one of them, again with only the ones every Odoo has. */
async function readTolerant(c: Client, model: string, id: number, wanted: string[], core: string[]): Promise<Record<string, unknown>> {
  for (const fields of [wanted, core]) {
    try {
      const r = rows(await c.call(model, 'read', [[id]], { fields }));
      if (r[0]) return r[0];
    } catch {
      // Try the shorter list.
    }
  }
  return {};
}

async function names(c: Client, model: string, list: number[], fields: string[]): Promise<Record<string, unknown>[]> {
  if (!list.length) return [];
  try {
    return rows(await c.call(model, 'read', [list], { fields }));
  } catch {
    return [];
  }
}

const invoiceChip = (r: Record<string, unknown>, now: number): LinkedRecord => {
  const s = invoiceStatus(str(r.state), str(r.payment_state), odooTime(r.invoice_date_due), now);
  return { id: r.id as number, name: str(r.name) && r.name !== '/' ? str(r.name) : `Draft #${r.id}`, status: r.move_type === 'out_refund' ? `Credit note · ${s.status}` : s.status, warn: s.warn && r.move_type !== 'out_refund', total: cents(r.amount_total) };
};

const QUOTE_WORDS: Record<string, string> = { draft: 'Quote', sent: 'Quote sent', sale: 'Approved', done: 'Locked', cancel: 'Cancelled' };

/** Everything extra about one record. Never throws. */
export async function fetchExtras(c: Client, model: RecordModel, rec: Pick<OdooRecordDetail, 'id' | 'lines'>, now: number = Date.now()): Promise<RecordExtras> {
  const quote = model === 'sale.order';
  const out: RecordExtras = { taxByLine: {}, payments: [], jobs: [], invoices: [], state: '' };
  const r = quote
    ? await readTolerant(c, model, rec.id, ['state', 'payment_term_id', 'user_id', 'origin', 'validity_date', 'sale_order_template_id', 'note', 'signed_by', 'signed_on', 'invoice_ids'], ['state', 'payment_term_id', 'user_id', 'note', 'invoice_ids'])
    : await readTolerant(c, model, rec.id, ['state', 'invoice_payment_term_id', 'invoice_user_id', 'invoice_origin', 'narration', 'fsm_order_ids'], ['state', 'invoice_payment_term_id', 'invoice_user_id', 'narration']);
  out.state = str(r.state);
  out.terms = m2oName(quote ? r.payment_term_id : r.invoice_payment_term_id) || undefined;
  out.salesperson = m2oName(quote ? r.user_id : r.invoice_user_id) || undefined;
  out.origin = str(quote ? r.origin : r.invoice_origin) || undefined;
  out.note = plain(quote ? r.note : r.narration) || undefined;
  if (quote) {
    out.expires = odooTime(r.validity_date);
    out.template = m2oName(r.sale_order_template_id) || undefined;
    out.signedBy = str(r.signed_by) || undefined;
    out.signedAt = odooTime(r.signed_on);
  }

  // Tax names per line.
  try {
    const lineIds = rec.lines.map((l) => l.id).filter((x): x is number => typeof x === 'number');
    const lines = await names(c, quote ? 'sale.order.line' : 'account.move.line', lineIds, [quote ? 'tax_ids' : 'tax_ids']);
    const taxIds = [...new Set(lines.flatMap((l) => ids(l.tax_ids)))];
    const taxes = await names(c, 'account.tax', taxIds, ['name']);
    const label = new Map(taxes.map((t) => [t.id as number, str(t.name)]));
    for (const l of lines) {
      const t = ids(l.tax_ids).map((i) => label.get(i)).filter(Boolean).join(', ');
      if (t) out.taxByLine[l.id as number] = t;
    }
  } catch {
    // Tax names are a nice-to-have.
  }

  if (!quote) {
    try {
      const pays = rows(await c.call('account.payment', 'search_read', [[['reconciled_invoice_ids', 'in', [rec.id]], ['state', '!=', 'canceled']]], { fields: ['date', 'amount', 'journal_id'], order: 'date asc, id asc', limit: 50 }));
      out.payments = pays.map((p) => ({ id: p.id as number, at: odooTime(p.date), amount: cents(p.amount), method: m2oName(p.journal_id) || 'Payment' }));
    } catch {
      out.payments = [];
    }
    // The quotation it came from (its name is the invoice's source document).
    const first = out.origin?.split(/[\s,]+/)[0];
    if (first) {
      try {
        const [o] = rows(await c.call('sale.order', 'search_read', [[['name', '=', first]]], { fields: ['name', 'state', 'amount_total'], limit: 1 }));
        if (o) out.quote = { id: o.id as number, name: str(o.name), status: QUOTE_WORDS[str(o.state)] ?? str(o.state), total: cents(o.amount_total) };
      } catch {
        // No quotation link.
      }
    }
    const jobIds = ids(r.fsm_order_ids);
    out.jobs = (await names(c, 'fsm.order', jobIds, ['name', 'stage_id'])).map((j) => ({ id: j.id as number, name: str(j.name), status: m2oName(j.stage_id) }));
  } else {
    out.invoices = (await names(c, 'account.move', ids(r.invoice_ids), ['name', 'state', 'payment_state', 'invoice_date_due', 'move_type', 'amount_total'])).map((i) => invoiceChip(i, now));
    try {
      out.jobs = rows(await c.call('fsm.order', 'search_read', [[['sale_id', '=', rec.id]]], { fields: ['name', 'stage_id'], limit: 20 })).map((j) => ({ id: j.id as number, name: str(j.name), status: m2oName(j.stage_id) }));
    } catch {
      out.jobs = [];
    }
  }
  return out;
}

/** The ways of paying this Odoo has: its cash and bank journals (a Venmo or card-reader journal shows up by its own name). */
export async function paymentJournals(c: Client): Promise<{ id: number; name: string }[]> {
  try {
    return rows(await c.call('account.journal', 'search_read', [[['type', 'in', ['bank', 'cash']]]], { fields: ['name'], order: 'id asc', limit: 30 }))
      .filter((j) => typeof j.id === 'number' && str(j.name))
      .map((j) => ({ id: j.id as number, name: str(j.name) }));
  } catch {
    return [];
  }
}

/** Odoo's Confirm button on a quotation. */
export async function confirmQuote(c: Client, id: number): Promise<void> {
  await c.call('sale.order', 'action_confirm', [[id]]);
}

/** Odoo's Cancel button on a quotation. */
export async function cancelQuote(c: Client, id: number): Promise<void> {
  await c.call('sale.order', 'action_cancel', [[id]]);
}

/** Confirms a draft invoice (posts it). */
export async function confirmInvoice(c: Client, id: number): Promise<void> {
  await postMove(c, id);
}

/**
 * Odoo's Create Invoice button on an approved quotation (what is on the order
 * becomes a draft invoice). Returns the new invoice's id, which it also ties to
 * the quotation's jobs. A quotation that already has one just returns it.
 */
export async function createInvoiceFromQuote(c: Client, orderId: number, jobIds: number[] = []): Promise<number> {
  const before = ids(rows(await c.call('sale.order', 'read', [[orderId]], { fields: ['invoice_ids'] }))[0]?.invoice_ids);
  const context = { active_model: 'sale.order', active_ids: [orderId], active_id: orderId };
  const wizard = (await c.call('sale.advance.payment.inv', 'create', [{ advance_payment_method: 'delivered' }], { context })) as number;
  await c.call('sale.advance.payment.inv', 'create_invoices', [[wizard]], { context });
  const after = ids(rows(await c.call('sale.order', 'read', [[orderId]], { fields: ['invoice_ids'] }))[0]?.invoice_ids);
  const made = after.filter((i) => !before.includes(i)).sort((a, b) => b - a)[0] ?? after.sort((a, b) => b - a)[0];
  if (!made) throw new Error("Odoo didn't make an invoice. Open the quotation in Odoo to see why.");
  for (const j of jobIds) await linkInvoiceToJob(c, made, j);
  return made;
}

/** A job's quotation and invoices in Odoo, for the job page's Billing card. Never throws. */
export async function fetchJobBilling(c: Client, fsmOrderId: number, now: number = Date.now()): Promise<{ quotes: (LinkedRecord & { kind: 'quotations' })[]; invoices: (LinkedRecord & { kind: 'invoices' })[] }> {
  const empty = { quotes: [], invoices: [] };
  try {
    const [job] = rows(await c.call('fsm.order', 'read', [[fsmOrderId]], { fields: ['sale_id', 'invoice_ids'] }));
    if (!job) return empty;
    const saleId = Array.isArray(job.sale_id) ? (job.sale_id[0] as number) : 0;
    let invIds = ids(job.invoice_ids);
    const quotes = (await names(c, 'sale.order', saleId ? [saleId] : [], ['name', 'state', 'amount_total', 'invoice_ids'])).map((o) => ({ kind: 'quotations' as const, id: o.id as number, name: str(o.name), status: QUOTE_WORDS[str(o.state)] ?? str(o.state), total: cents(o.amount_total), invoiceIds: ids(o.invoice_ids) }));
    invIds = [...new Set([...invIds, ...quotes.flatMap((q) => q.invoiceIds)])];
    const invoices = (await names(c, 'account.move', invIds, ['name', 'state', 'payment_state', 'invoice_date_due', 'move_type', 'amount_total'])).map((i) => ({ kind: 'invoices' as const, ...invoiceChip(i, now) }));
    return { quotes: quotes.map(({ invoiceIds: _ignored, ...q }) => q), invoices };
  } catch {
    return empty;
  }
}
