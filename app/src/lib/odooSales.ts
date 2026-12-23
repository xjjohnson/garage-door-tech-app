/**
 * Quotes and invoices sent from the phone to Odoo. A quote the customer said
 * yes to becomes a confirmed sales order (sale.order); an invoice becomes a
 * posted customer invoice (account.move), tied to that sales order when there
 * is one, and the payments recorded on the phone are registered against it.
 * Odoo keeps the books; the phone reads back what's paid and what's owed.
 *
 * Each line uses the Odoo product its price-sheet line is linked to; a line
 * with no product (a price typed on the phone) uses one "Garage door service"
 * product, made in Odoo the first time it's needed. Odoo applies its own taxes
 * for each product, so the Odoo total is shown back on the phone.
 */
import { addJobToInvoice } from './jobLinks';
import { addonHas } from './addonStatus';
import { createOnce } from './addonCreate';
import type { OdooClient } from './odoo';
import { formatMoney, type OdooLink } from './prices';
import type { PayMethod, Payment } from './invoices';
import type { QuoteLine } from './quote';

/** A record the phone sent to Odoo. */
export interface OdooRef {
  id: number;
  /** "S00012" or "INV/2026/00007". */
  name: string;
}

/** What Odoo says about an invoice the phone sent. */
/** Odoo has no such invoice any more: it was deleted there. */
export class InvoiceGone extends Error {
  constructor() {
    super('That invoice is no longer in Odoo.');
  }
}

/** What `voided` says on an invoice that was deleted in Odoo (the phone's copy is voided). */
export const DELETED_IN_ODOO = 'deleted';

export interface OdooInvoiceState extends OdooRef {
  /** Cents, with Odoo's taxes. */
  total: number;
  /** Still owed, cents. */
  residual: number;
  /** Odoo's payment_state: not_paid, partial, in_payment, paid, reversed. */
  paymentState: string;
  /** Phone payments already registered in Odoo. */
  sentPayments: string[];
  checkedAt: number;
  /** The customer signature (its id) already attached to the invoice in Odoo. */
  signatureSent?: string;
  /** Odoo's amounts before tax and its tax, cents (read since 0.5.17). */
  untaxed?: number;
  tax?: number;
  /** Odoo's invoice lines (read since 0.5.18): the phone shows these once the invoice is in Odoo. */
  lines?: OdooInvoiceLine[];
  /** Voided on the phone and undone in Odoo (since 0.5.39): "cancelled", or the credit note's number. */
  voided?: string;
  /** Cents the customer had paid on a voided invoice: what is refunded to them on the credit note. */
  refund?: number;
  /** The refund was recorded in Odoo as a payment on the credit note, so it is Paid there. */
  refundPaid?: boolean;
}

export interface OdooInvoiceLine {
  label: string;
  qty: number;
  /** The line's amount before tax, cents. */
  cents: number;
  /** A part (material), not labor: by the Odoo product's type (a service is labor), else by whether Odoo taxed the line. */
  taxable?: boolean;
  /** A section heading or note, not a charge. */
  display?: 'section' | 'note';
}

/** The product a line without a linked Odoo product goes in as. */
export const SERVICE_PRODUCT_CODE = 'GDT-SERVICE';

const ODOO_PAY_LABEL: Record<string, string> = { not_paid: 'Not paid', partial: 'Partly paid', in_payment: 'In payment', paid: 'Paid', reversed: 'Reversed', invoicing_legacy: 'Paid' };
export const odooPaymentLabel = (s: string) => ODOO_PAY_LABEL[s] ?? s;

/** Odoo amounts are dollars as floats. */
const toCents = (v: unknown) => (typeof v === 'number' ? Math.round(v * 100) : 0);

/** Order or invoice line values for the phone's lines. Lines with nothing to charge are left out. */
export function lineValues(lines: QuoteLine[], links: Record<string, OdooLink>, serviceProduct: (taxable: boolean) => number, qtyField: 'product_uom_qty' | 'quantity'): Record<string, unknown>[] {
  return lines
    .filter((l) => l.display || l.cents !== 0)
    .map((l) => {
      if (l.display) return { display_type: l.display === 'note' ? 'line_note' : 'line_section', name: l.label };
      const linked = l.key ? links[l.key]?.id : undefined;
      const qty = l.qty && l.qty > 0 ? l.qty : 1;
      return { product_id: linked ?? l.productId ?? serviceProduct(!!l.taxable), name: l.label, [qtyField]: qty, price_unit: l.cents / qty / 100, ...(l.discountPct ? { discount: l.discountPct } : {}) };
    });
}

/** What the catch-all service product is called. Older Odoos made it "Garage door service"; that name alone is changed, and one the owner renamed is left as it is. */
export const SERVICE_PRODUCT_NAME = 'Service';
const OLD_SERVICE_PRODUCT_NAME = 'Garage door service';

/** Finds, or makes the first time, the service product for lines that aren't linked to an Odoo product. */
export async function serviceProduct(client: OdooClient): Promise<number> {
  const found = (await client.call('product.product', 'search', [[['default_code', '=', SERVICE_PRODUCT_CODE]]], { limit: 1 })) as number[];
  if (found[0]) {
    // One quiet rename of the old name; one the owner changed, or a user without the right to edit products, is left alone.
    try {
      const [row] = (await client.call('product.product', 'read', [[found[0]]], { fields: ['name'] })) as { name?: unknown }[];
      if (row?.name === OLD_SERVICE_PRODUCT_NAME) await client.call('product.product', 'write', [[found[0]], { name: SERVICE_PRODUCT_NAME }]);
    } catch {
      // Keep the name it has.
    }
    return found[0];
  }
  return (await client.call('product.product', 'create', [{ name: SERVICE_PRODUCT_NAME, default_code: SERVICE_PRODUCT_CODE, type: 'service', sale_ok: true, list_price: 0, taxes_id: [[6, 0, []]] }])) as number;
}

/** The product a part with no Odoo product goes in as. It has no tax set by the app, so Odoo applies the company's normal sales tax. */
export const PARTS_PRODUCT_CODE = 'GDT-PARTS';
export const PARTS_PRODUCT_NAME = 'Parts';

/** Finds, or makes the first time, the shared "Parts" product. Its sales tax is left to Odoo's own default, so the app never works out tax. */
export async function partsProduct(client: OdooClient): Promise<number> {
  const found = (await client.call('product.product', 'search', [[['default_code', '=', PARTS_PRODUCT_CODE]]], { limit: 1 })) as number[];
  if (found[0]) return found[0];
  return (await client.call('product.product', 'create', [{ name: PARTS_PRODUCT_NAME, default_code: PARTS_PRODUCT_CODE, type: 'consu', sale_ok: true, purchase_ok: false, list_price: 0 }])) as number;
}

/** Looks up the shared Service and Parts products only when a line needs one, and returns the picker lineValues wants. */
export async function fallbackProducts(client: OdooClient, lines: QuoteLine[], links: Record<string, OdooLink>): Promise<(taxable: boolean) => number> {
  const open = lines.filter((l) => l.cents !== 0 && !l.display && !(l.key && links[l.key]) && !l.productId);
  const service = open.some((l) => !l.taxable) ? await serviceProduct(client) : 0;
  const parts = open.some((l) => l.taxable) ? await partsProduct(client) : 0;
  return (taxable) => (taxable ? parts : service);
}

async function prepare(client: OdooClient, lines: QuoteLine[], links: Record<string, OdooLink>, qtyField: 'product_uom_qty' | 'quantity') {
  return lineValues(lines, links, await fallbackProducts(client, lines, links), qtyField);
}

/** The order's customer reference: the tier first ("Better · 12 Elm St"), so reports can tell which option sold. */
export const orderRef = (tierLabel: string, address: string) => [tierLabel, address.trim()].filter(Boolean).join(' · ');

/** Marks an order as made by this phone's request, in its Source Document. */
export const ORDER_MARK = 'Johnsons';

/** Sends the option the customer picked as a confirmed sales order. */
export async function sendOrder(client: OdooClient, partnerId: number, lines: QuoteLine[], links: Record<string, OdooLink>, ref: string, shipId?: number, requestId?: string): Promise<OdooRef> {
  const order_line = (await prepare(client, lines, links, 'product_uom_qty')).map((v) => [0, 0, v]);
  const vals = { partner_id: partnerId, client_order_ref: ref || false, ...(shipId ? { partner_shipping_id: shipId } : {}), order_line };
  // With the add-on the request id makes a resend after a lost reply return the first order instead of a second one.
  let id: number;
  if (requestId && addonHas('request_ids')) {
    id = await createOnce(client, 'sale.order', requestId, vals);
  } else if (requestId) {
    // Without the add-on: the phone's own id goes in the order's Source Document, and an order already carrying it is reused, so a lost reply then a resend makes one order.
    const origin = `${ORDER_MARK} ${requestId}`;
    const there = (await client.call('sale.order', 'search', [[['origin', '=', origin]]], { limit: 1 })) as number[];
    id = there[0] ?? ((await client.call('sale.order', 'create', [{ ...vals, origin }])) as number);
  } else {
    id = (await client.call('sale.order', 'create', [vals])) as number;
  }
  const [state] = (await client.call('sale.order', 'read', [[id]], { fields: ['state'] })) as { state?: string }[];
  // An order that was already confirmed (found again after a lost reply) is not confirmed twice.
  // An order with nothing on it (every line was $0) stays a quotation instead of becoming an empty sales order.
  const filled = order_line.length > 0;
  if (filled && (!state?.state || state.state === 'draft' || state.state === 'sent')) await client.call('sale.order', 'action_confirm', [[id]]);
  const [row] = (await client.call('sale.order', 'read', [[id]], { fields: ['name'] })) as { name?: string }[];
  return { id, name: row?.name ?? `#${id}` };
}

/**
 * The confirmed sales order for an invoice made without one (a ticket
 * finished offline): the ticket's draft quotation gets the invoice's lines
 * and is confirmed, or, if there's no draft left, a new order is made.
 */
export async function confirmOrderFor(client: OdooClient, partnerId: number, lines: QuoteLine[], links: Record<string, OdooLink>, ref: string, draft?: OdooRef, shipId?: number, requestId?: string): Promise<OdooRef> {
  if (draft) {
    const [row] = (await client.call('sale.order', 'read', [[draft.id]], { fields: ['state', 'name'] })) as { state?: string; name?: string }[];
    if (row?.state === 'draft' || row?.state === 'sent') {
      const vals = await prepare(client, lines, links, 'product_uom_qty');
      await client.call('sale.order', 'write', [[draft.id], { client_order_ref: ref || false, ...(shipId ? { partner_shipping_id: shipId } : {}), order_line: [[5, 0, 0], ...vals.map((v) => [0, 0, v])] }]);
      await client.call('sale.order', 'action_confirm', [[draft.id]]);
      return { id: draft.id, name: row.name ?? draft.name };
    }
  }
  return sendOrder(client, partnerId, lines, links, ref, shipId, requestId);
}

/**
 * Sends an invoice and posts it. When the job's sales order is in Odoo, the
 * invoice lines are tied to its lines, so Odoo shows the order as invoiced.
 */
export async function sendInvoice(client: OdooClient, partnerId: number, lines: QuoteLine[], links: Record<string, OdooLink>, ref: string, order?: OdooRef, shipId?: number, requestId?: string, fsmOrderId?: number, earlierJobId?: number): Promise<OdooInvoiceState> {
  const vals = await prepare(client, lines, links, 'quantity');
  if (order) {
    const orderLines = (await client.call('sale.order.line', 'search_read', [[['order_id', '=', order.id], ['display_type', '=', false]]], { fields: ['id'], order: 'sequence asc, id asc' })) as { id: number }[];
    // Same lines in the same order as the quote, unless prices changed the list since. Headings and notes carry no link.
    const priced = vals.filter((v) => !v.display_type);
    if (orderLines.length === priced.length) priced.forEach((v, i) => (v.sale_line_ids = [[6, 0, [orderLines[i].id]]]));
  }
  // The invoice carries the terms its quotation has (switched on at the ticket), else none: an explicit empty narration keeps Odoo's default terms off.
  let narration: string | false = false;
  if (order) {
    try {
      const [o] = (await client.call('sale.order', 'read', [[order.id]], { fields: ['note'] })) as { note?: unknown }[];
      if (typeof o?.note === 'string' && o.note.replace(/<[^>]*>/g, '').trim()) narration = o.note;
    } catch {
      // The order's note is a nice-to-have; the invoice goes out clean.
    }
  }
  // Without the add-on the phone's own id goes in the invoice's Source Document (after the order's name), the same way orders do it, so a resend can find the first invoice.
  const useAddon = !!requestId && addonHas('request_ids');
  const mark = requestId ? `${ORDER_MARK} ${requestId}` : '';
  const origin = [order?.name, !useAddon && mark ? mark : ''].filter(Boolean).join(' ');
  const moveVals = { move_type: 'out_invoice', partner_id: partnerId, ref: ref || false, narration, ...(shipId ? { partner_shipping_id: shipId } : {}), ...(origin ? { invoice_origin: origin } : {}), invoice_line_ids: vals.map((v) => [0, 0, v]) };
  // With the add-on the request id makes a resend after a lost reply return the first invoice. Posting an already posted invoice does nothing.
  let id: number;
  if (requestId && useAddon) id = await createOnce(client, 'account.move', requestId, moveVals);
  else {
    const there = mark ? ((await client.call('account.move', 'search', [[['move_type', '=', 'out_invoice'], ['invoice_origin', 'ilike', mark]]], { limit: 1 })) as number[]) : [];
    id = there[0] ?? ((await client.call('account.move', 'create', [moveVals])) as number);
  }
  await postMove(client, id);
  if (fsmOrderId) {
    await linkInvoiceToJob(client, id, fsmOrderId);
    // Every other job on the same quotation (a job closed as a quote, then the one that finished it) and the job a warranty callback is about are listed on the invoice too.
    await linkRelatedJobs(client, id, fsmOrderId, order?.id, earlierJobId);
  }
  return readInvoice(client, id, []);
}

/**
 * Ties an invoice to the job's Field Service order, so Odoo's "Field Service orders
 * associated to this invoice" fills in. OCA's fieldservice_account keeps the link on the
 * order (invoice_lines, the invoice's product lines); the invoice's own list is filled by a
 * second write. Best effort: without that module, or if Odoo refuses, the invoice stands as is.
 */
export async function linkInvoiceToJob(client: Pick<OdooClient, 'call'>, moveId: number, fsmOrderId: number): Promise<boolean> {
  try {
    const f = (await client.call('fsm.order', 'fields_get', [['invoice_lines']], { attributes: ['type'] })) as Record<string, unknown>;
    if (!f.invoice_lines) return false;
    const ids = (await client.call('account.move.line', 'search', [[['move_id', '=', moveId], ['display_type', '=', 'product']]])) as number[];
    if (!ids.length) return false;
    await client.call('fsm.order', 'write', [[fsmOrderId], { invoice_lines: ids.map((i) => [4, i]) }]);
    // The invoice's own "Field Service Orders" table is a separate stored list that Odoo does not work out from the order, so it is filled here too.
    await client.call('account.move', 'write', [[moveId], { fsm_order_ids: [[4, fsmOrderId]], fsm_order_count: 1 }]).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

/** Lists the other jobs tied to the quotation, and the earlier job of a callback, on the invoice. Best effort. */
export async function linkRelatedJobs(client: Pick<OdooClient, 'call'>, moveId: number, fsmOrderId: number, orderId?: number, earlierJobId?: number): Promise<void> {
  try {
    const others = new Set<number>();
    if (orderId) {
      const rows = (await client.call('fsm.order', 'search', [[['sale_id', '=', orderId], ['id', '!=', fsmOrderId]]])) as number[];
      rows.forEach((r) => others.add(r));
    }
    if (earlierJobId && earlierJobId !== fsmOrderId) others.add(earlierJobId);
    for (const id of others) await addJobToInvoice(client, moveId, id);
  } catch {
    // The invoice is posted and linked to its own job; the extra links are a nice-to-have.
  }
}

/**
 * Posts a move. A move Odoo set to auto-post on a date ("This move is
 * configured to be auto-posted on ...") refuses a manual post, so the
 * auto-post is switched off and it is posted now.
 */
export async function postMove(client: Pick<OdooClient, 'call'>, id: number): Promise<void> {
  // Odoo refuses a manual post of a move set to auto-post on a date, so switch that off first (when this Odoo has the field).
  let alreadyPosted = false;
  const clearAutoPost = async (): Promise<boolean> => {
    try {
      const [row] = (await client.call('account.move', 'read', [[id]], { fields: ['auto_post', 'state'] })) as { auto_post?: unknown; state?: unknown }[];
      if (row && row.state !== undefined && row.state !== 'draft') alreadyPosted = true;
      if (!row || row.auto_post === undefined || row.auto_post === 'no' || row.auto_post === false) return false;
      await client.call('account.move', 'write', [[id], { auto_post: 'no' }]);
      return true;
    } catch {
      return false;
    }
  };
  await clearAutoPost();
  // An invoice found again after a lost reply is already posted: nothing to do.
  if (alreadyPosted) return;
  try {
    await client.call('account.move', 'action_post', [[id]]);
  } catch (e) {
    // Still refused for that reason (or the read above couldn't tell): switch it off now and post once more.
    if ((await clearAutoPost()) || /auto-?posted/i.test(e instanceof Error ? e.message : String(e))) {
      await client.call('account.move', 'write', [[id], { auto_post: 'no' }]).catch(() => undefined);
      await client.call('account.move', 'action_post', [[id]]);
      return;
    }
    throw e;
  }
}

/** What Odoo says is paid and owed now. */
export async function readInvoice(client: OdooClient, id: number, sentPayments: string[], now: number = Date.now()): Promise<OdooInvoiceState> {
  const [r] = (await client.call('account.move', 'read', [[id]], { fields: ['name', 'amount_untaxed', 'amount_tax', 'amount_total', 'amount_residual', 'payment_state', 'invoice_line_ids'] })) as Record<string, unknown>[];
  if (!r) throw new InvoiceGone();
  const lines = await readLines(client, r.invoice_line_ids);
  return {
    id,
    name: typeof r.name === 'string' ? r.name : `#${id}`,
    total: toCents(r.amount_total),
    residual: toCents(r.amount_residual),
    paymentState: typeof r.payment_state === 'string' ? r.payment_state : 'not_paid',
    sentPayments,
    checkedAt: now,
    ...(typeof r.amount_untaxed === 'number' ? { untaxed: toCents(r.amount_untaxed), tax: toCents(r.amount_tax) } : {}),
    ...(lines ? { lines } : {}),
  };
}

/** The Odoo type of each product ('service' for labor, 'consu' for goods); empty when Odoo can't say. */
async function productTypes(client: OdooClient, ids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (ids.length === 0) return out;
  try {
    const rows = (await client.call('product.product', 'read', [[...new Set(ids)]], { fields: ['type'] })) as { id: number; type?: unknown }[];
    for (const r of rows ?? []) if (typeof r.type === 'string') out.set(r.id, r.type);
  } catch {
    // Without product types the tax on the line decides.
  }
  return out;
}

/** Part or labor for one Odoo line: its product's type first, else whether the line was taxed. */
function partFlag(l: Record<string, unknown>, types: Map<number, string>): { taxable?: boolean } {
  const type = Array.isArray(l.product_id) ? types.get(Number(l.product_id[0])) : undefined;
  if (type) return { taxable: type !== 'service' };
  return Array.isArray(l.tax_ids) ? { taxable: l.tax_ids.length > 0 } : {};
}

/** The invoice's lines as Odoo has them, in order: product lines plus section headings and notes. */
async function readLines(client: OdooClient, ids: unknown): Promise<OdooInvoiceLine[] | undefined> {
  if (!Array.isArray(ids) || ids.length === 0) return undefined;
  const rows = await client.call('account.move.line', 'read', [ids], { fields: ['name', 'quantity', 'price_subtotal', 'display_type', 'sequence', 'tax_ids', 'product_id'] });
  if (!Array.isArray(rows)) return undefined;
  const types = await productTypes(client, (rows as Record<string, unknown>[]).map((l) => (Array.isArray(l.product_id) ? Number(l.product_id[0]) : 0)).filter((x) => x > 0));
  return (rows as Record<string, unknown>[])
    .filter((l) => !l.display_type || l.display_type === 'product' || l.display_type === 'line_section' || l.display_type === 'line_note')
    .sort((a, b) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0))
    .map((l): OdooInvoiceLine => {
      const label = typeof l.name === 'string' ? l.name : '';
      if (l.display_type === 'line_section' || l.display_type === 'line_note') return { label, qty: 1, cents: 0, display: l.display_type === 'line_note' ? 'note' : 'section' };
      return { label: label.split('\n')[0], qty: typeof l.quantity === 'number' ? l.quantity : 1, cents: toCents(l.price_subtotal), ...partFlag(l, types) };
    });
}

/** Cash goes to a cash journal; checks and the payment apps to the bank. */
export const journalType = (m: PayMethod): 'cash' | 'bank' => (m === 'cash' ? 'cash' : 'bank');

/** The words a journal's name carries for each way of paying, so a journal named "Venmo" gets Venmo payments. */
const JOURNAL_WORDS: Record<PayMethod, RegExp> = { cash: /\bcash\b(?!\s*app)/i, check: /cheque|check/i, cashapp: /cash\s*app/i, venmo: /venmo/i, zelle: /zelle/i };

/** The journal a payment goes to: one named for its method when Odoo has one, else the first cash or bank journal of the right type, else any. */
export function pickJournal(journals: { id: number; name: string; type: string }[], m: PayMethod): number | undefined {
  const named = journals.find((j) => JOURNAL_WORDS[m].test(j.name));
  if (named) return named.id;
  return (journals.find((j) => j.type === journalType(m)) ?? journals[0])?.id;
}

/** The tag in a payment's memo that finds it again: a retry after a lost reply must not register it twice. */
export const paymentTag = (id: string) => `[app ${id}]`;

/** Registers phone payments in Odoo the way its Register Payment button does. Returns the ids that went through. */
export async function sendPayments(client: OdooClient, invoiceId: number, payments: Payment[], methodLabel: (m: PayMethod) => string): Promise<string[]> {
  let journals: { id: number; name: string; type: string }[] | undefined;
  const sent: string[] = [];
  for (const p of payments) {
    const tag = paymentTag(p.id);
    // A reply lost after Odoo made the payment leaves the phone thinking it is unsent: look for its tag first.
    if (await paymentThere(client, tag)) {
      sent.push(p.id);
      continue;
    }
    // Odoo already shows the invoice paid in full (paid in Odoo, or an earlier send): nothing is left to register, so it counts as sent.
    if (await invoiceSettled(client, invoiceId)) {
      sent.push(p.id);
      continue;
    }
    // Nothing goes to Odoo for $0, or for more than the invoice still owes: it stays on the phone, flagged, so a person looks at it.
    if (!(p.amount > 0)) throw new Error('A $0 payment was not sent to Odoo. Remove it and record the real amount.');
    const owed = await invoiceOwed(client, invoiceId);
    if (owed !== undefined && p.amount > owed) throw new Error(`This payment is more than the ${formatMoney(owed)} the invoice still owes, so it was not sent to Odoo. Fix the amount.`);
    journals ??= (await client.call('account.journal', 'search_read', [[['type', 'in', ['bank', 'cash']]]], { fields: ['name', 'type'], order: 'id asc', limit: 50 })) as { id: number; name: string; type: string }[];
    const journal = pickJournal(journals ?? [], p.method);
    if (!journal) throw new Error('Odoo has no bank or cash journal to record payments in.');
    const context = { active_model: 'account.move', active_ids: [invoiceId] };
    const memo = [methodLabel(p.method), p.reference, tag].filter(Boolean).join(' ');
    const wizard = (await client.call(
      'account.payment.register',
      'create',
      [{ amount: p.amount / 100, payment_date: localDay(p.at), journal_id: journal, communication: memo }],
      { context },
    )) as number;
    try {
      await client.call('account.payment.register', 'action_create_payments', [[wizard]], { context });
    } catch (e) {
      // Odoo refuses when the invoice got paid between the check above and now: same as settled.
      if (!/nothing left to pay|no payment registration is necessary/i.test(e instanceof Error ? e.message : String(e))) throw e;
    }
    sent.push(p.id);
  }
  return sent;
}

/** What Odoo says is still owed on the invoice, in cents; undefined when Odoo can't say. */
async function invoiceOwed(client: Pick<OdooClient, 'call'>, invoiceId: number): Promise<number | undefined> {
  try {
    const [r] = (await client.call('account.move', 'read', [[invoiceId]], { fields: ['amount_residual'] })) as { amount_residual?: unknown }[];
    return r && typeof r.amount_residual === 'number' ? Math.round(r.amount_residual * 100) : undefined;
  } catch {
    return undefined;
  }
}

/** Whether Odoo says the invoice has nothing left to pay. When Odoo can't say, it counts as not settled. */
async function invoiceSettled(client: Pick<OdooClient, 'call'>, invoiceId: number): Promise<boolean> {
  try {
    const [r] = (await client.call('account.move', 'read', [[invoiceId]], { fields: ['amount_residual', 'payment_state'] })) as { amount_residual?: unknown; payment_state?: unknown }[];
    return !!r && typeof r.amount_residual === 'number' && r.amount_residual <= 0 && (r.payment_state === 'paid' || r.payment_state === 'in_payment');
  } catch {
    return false;
  }
}

/** Whether a payment with this tag is already in Odoo. When Odoo can't say, it counts as not there. */
async function paymentThere(client: Pick<OdooClient, 'call'>, tag: string): Promise<boolean> {
  try {
    const rows = (await client.call('account.payment', 'search_read', [[['memo', 'ilike', tag]]], { fields: ['id'], limit: 1 })) as unknown[];
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
}

/**
 * Undoes an invoice in Odoo after it was voided on the phone: a draft is
 * cancelled; a posted one gets a credit note (Odoo's Reverse button), which
 * is posted and, while the invoice is still owed, set against it so it shows
 * as reversed. What the customer had already paid (a paid or part-paid
 * invoice) stays open on the credit note, and is refunded there: a payment on
 * the credit note in the same journal, and the same payment method where the
 * journal has it, as the one it came in by (Justin, Nov 13).
 * Returns "cancelled" or the credit note's number, the cents refunded, and
 * whether the refund is recorded in Odoo.
 */
export async function voidInvoice(client: OdooClient, id: number, reason: string): Promise<{ voided: string; refund: number; refundPaid: boolean }> {
  const [r] = (await client.call('account.move', 'read', [[id]], { fields: ['state', 'amount_residual', 'journal_id'] })) as { state?: string; amount_residual?: number; journal_id?: unknown }[];
  if (!r) throw new InvoiceGone();
  if (r.state === 'cancel') return { voided: 'cancelled', refund: 0, refundPaid: false };
  if (r.state === 'draft') {
    await client.call('account.move', 'button_cancel', [[id]]);
    return { voided: 'cancelled', refund: 0, refundPaid: false };
  }
  const existing = (await client.call('account.move', 'search_read', [[['reversed_entry_id', '=', id], ['state', '!=', 'cancel']]], { fields: ['id', 'name', 'state'], limit: 1 })) as { id: number; name?: string; state?: string }[];
  let credit = existing[0];
  if (!credit) {
    const context = { active_model: 'account.move', active_ids: [id] };
    // Odoo needs the journal named over RPC (its Reverse button fills it in): the invoice's own.
    const journal = Array.isArray(r.journal_id) && typeof r.journal_id[0] === 'number' ? r.journal_id[0] : undefined;
    const wizard = (await client.call('account.move.reversal', 'create', [{ move_ids: [[6, 0, [id]]], reason, date: localDay(Date.now()), ...(journal ? { journal_id: journal } : {}) }], { context })) as number;
    await client.call('account.move.reversal', 'reverse_moves', [[wizard]], { context });
    credit = ((await client.call('account.move', 'search_read', [[['reversed_entry_id', '=', id], ['state', '!=', 'cancel']]], { fields: ['id', 'name', 'state'], limit: 1 })) as { id: number; name?: string; state?: string }[])[0];
    if (!credit) throw new Error("Odoo didn't make the credit note.");
  }
  // A credit note dated ahead is set to auto-post in Odoo, which refuses a manual post: postMove switches that off.
  if (credit.state === 'draft') await postMove(client, credit.id);
  if ((r.amount_residual ?? 0) > 0) {
    // Set the credit note against the invoice, like Odoo's "Add" on its outstanding credits.
    const lines = (await client.call('account.move.line', 'search', [[['move_id', '=', credit.id], ['account_type', '=', 'asset_receivable'], ['reconciled', '=', false]]], { limit: 1 })) as number[];
    if (lines[0]) await client.call('account.move', 'js_assign_outstanding_line', [[id], lines[0]]);
  }
  // What is still open on the credit note is what was paid on the invoice: the customer is owed it back.
  const [named] = (await client.call('account.move', 'read', [[credit.id]], { fields: ['name', 'amount_residual'] })) as { name?: string; amount_residual?: number }[];
  const refund = Math.max(0, Math.round((named?.amount_residual ?? 0) * 100));
  if (refund > 0) await refundCredit(client, id, credit.id, refund);
  return { voided: named?.name || credit.name || `#${credit.id}`, refund, refundPaid: refund > 0 };
}

/**
 * Pays the customer back on a credit note, like Odoo's Pay button on it: in
 * the journal the invoice's payment went into, and the matching outbound
 * payment method line when the journal has one (otherwise Odoo's default).
 */
async function refundCredit(client: OdooClient, invoiceId: number, creditId: number, cents: number): Promise<void> {
  let journal: number | undefined;
  let methodLine: number | undefined;
  const [inv] = (await client.call('account.move', 'read', [[invoiceId]], { fields: ['payment_ids'] })) as { payment_ids?: number[] }[];
  const paymentIds = Array.isArray(inv?.payment_ids) ? inv.payment_ids : [];
  if (paymentIds.length) {
    const pays = (await client.call('account.payment', 'read', [paymentIds], { fields: ['journal_id', 'payment_method_line_id', 'date'] })) as { journal_id?: unknown; payment_method_line_id?: unknown; date?: string }[];
    const last = [...pays].sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))[0];
    journal = Array.isArray(last?.journal_id) && typeof last.journal_id[0] === 'number' ? last.journal_id[0] : undefined;
    const lineId = Array.isArray(last?.payment_method_line_id) && typeof last.payment_method_line_id[0] === 'number' ? last.payment_method_line_id[0] : undefined;
    if (journal && lineId) {
      const [line] = (await client.call('account.payment.method.line', 'read', [[lineId]], { fields: ['payment_method_id'] })) as { payment_method_id?: unknown }[];
      const method = Array.isArray(line?.payment_method_id) && typeof line.payment_method_id[0] === 'number' ? line.payment_method_id[0] : undefined;
      if (method) {
        const out = (await client.call('account.payment.method.line', 'search', [[['journal_id', '=', journal], ['payment_type', '=', 'outbound'], ['payment_method_id', '=', method]]], { limit: 1 })) as number[];
        methodLine = out[0];
      }
    }
  }
  if (!journal) {
    const found = (await client.call('account.journal', 'search', [[['type', 'in', ['bank', 'cash']]]], { limit: 1 })) as number[];
    journal = found[0];
  }
  if (!journal) throw new Error('Odoo has no bank or cash journal to record the refund in.');
  const context = { active_model: 'account.move', active_ids: [creditId] };
  const wizard = (await client.call(
    'account.payment.register',
    'create',
    [{ amount: cents / 100, payment_date: localDay(Date.now()), journal_id: journal, ...(methodLine ? { payment_method_line_id: methodLine } : {}), communication: 'Refund of a voided invoice' }],
    { context },
  )) as number;
  await client.call('account.payment.register', 'action_create_payments', [[wizard]], { context });
}

/** What the invoice screen says about a voided invoice that is (or is going to be) undone in Odoo. */
export function voidNote(o: Pick<OdooInvoiceState, 'name' | 'voided' | 'refund' | 'refundPaid'>): string {
  if (o.voided === DELETED_IN_ODOO) return 'Voided: this invoice was deleted in Odoo, so it no longer counts as owed.';
  if (o.voided === 'cancelled') return `Voided: ${o.name} is cancelled in Odoo.`;
  if (!o.voided) return 'Voided on the phone. It is cancelled in Odoo (a credit note if posted) once the phone has signal.';
  if (!o.refund) return `Voided: credit note ${o.voided} reverses it in Odoo.`;
  const paid = formatMoney(o.refund);
  return o.refundPaid
    ? `Voided: credit note ${o.voided} reverses it in Odoo. The customer had paid ${paid}, and the refund is recorded on the credit note in Odoo, so hand ${paid} back.`
    : `Voided: credit note ${o.voided} reverses it in Odoo. The customer had paid ${paid}, so refund them ${paid} from that credit note in Odoo.`;
}

/**
 * Saves the customer's quote signature on the sales order in Odoo, in its own
 * signature fields (the ones Odoo's online signing fills): the drawing as a
 * PNG, who signed and when. Returns false if this Odoo's sales orders have no
 * signature field.
 */
export async function sendOrderSignature(client: OdooClient, orderId: number, sig: { name: string; at: number; png: string }): Promise<boolean> {
  const fields = (await client.call('sale.order', 'fields_get', [['signature', 'signed_by', 'signed_on']], { attributes: ['type'] })) as Record<string, unknown>;
  const hasField = !!fields && 'signature' in fields;
  const who = sig.name.trim() || 'Customer';
  if (hasField) {
    const on = new Date(sig.at).toISOString().replace('T', ' ').slice(0, 19);
    await client.call('sale.order', 'write', [[orderId], { signature: sig.png, ...('signed_by' in fields ? { signed_by: who } : {}), ...('signed_on' in fields ? { signed_on: on } : {}) }]);
  }
  // Writing Odoo's signature fields leaves nothing in the chatter, so the signed approval is also posted as a note
  // with the drawing attached: it is what shows in the quotation's notes.
  try {
    const att = (await client.call('ir.attachment', 'create', [{ name: `Signature - ${who}.png`, type: 'binary', datas: sig.png, res_model: 'sale.order', res_id: orderId, mimetype: 'image/png' }])) as number;
    await client.call('sale.order', 'message_post', [[orderId]], { body: `<p>Estimate approved: signed by ${who.replace(/&/g, '&amp;').replace(/</g, '&lt;')} on ${new Date(sig.at).toLocaleString('en-US')} in the app.</p>`, attachment_ids: [att], message_type: 'comment', subtype_xmlid: 'mail.mt_note' });
    return true;
  } catch (e) {
    // The signature field alone still counts when only the note failed.
    if (hasField) return true;
    throw e;
  }
}

/** A time as the phone's calendar day (YYYY-MM-DD), so an evening payment isn't dated tomorrow by UTC. */
const localDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Reads a stored OdooRef. */
export function parseRef(v: unknown): OdooRef | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>;
  return typeof r.id === 'number' && typeof r.name === 'string' ? { id: r.id, name: r.name } : undefined;
}

/** Reads a stored OdooInvoiceState. */
export function parseInvoiceState(v: unknown): OdooInvoiceState | undefined {
  const ref = parseRef(v);
  if (!ref) return undefined;
  const r = v as Record<string, unknown>;
  const n = (x: unknown) => (typeof x === 'number' ? x : 0);
  return {
    ...ref,
    total: n(r.total),
    residual: n(r.residual),
    paymentState: typeof r.paymentState === 'string' ? r.paymentState : 'not_paid',
    sentPayments: Array.isArray(r.sentPayments) ? r.sentPayments.filter((x): x is string => typeof x === 'string') : [],
    checkedAt: n(r.checkedAt),
    ...(typeof r.signatureSent === 'string' ? { signatureSent: r.signatureSent } : {}),
    ...(typeof r.voided === 'string' && r.voided ? { voided: r.voided } : {}),
    ...(typeof r.refund === 'number' && r.refund > 0 ? { refund: r.refund } : {}),
    ...(r.refundPaid === true ? { refundPaid: true } : {}),
    ...(typeof r.untaxed === 'number' ? { untaxed: r.untaxed, tax: n(r.tax) } : {}),
    ...(Array.isArray(r.lines)
      ? {
          lines: r.lines.flatMap((l): OdooInvoiceLine[] => {
            if (!l || typeof l !== 'object') return [];
            const y = l as Record<string, unknown>;
            return [{ label: typeof y.label === 'string' ? y.label : '', qty: n(y.qty) || 1, cents: n(y.cents), ...(typeof y.taxable === 'boolean' ? { taxable: y.taxable } : {}), ...(y.display === 'section' || y.display === 'note' ? { display: y.display } : {}) }];
          }),
        }
      : {}),
  };
}

/** Attaches the signed page (a PDF) to the invoice in Odoo, with a note in its chatter. */
export async function sendSignature(client: Pick<OdooClient, 'call'>, moveId: number, fileName: string, pdfBase64: string, note: string): Promise<void> {
  const id = (await client.call('ir.attachment', 'create', [{ name: fileName, type: 'binary', datas: pdfBase64, res_model: 'account.move', res_id: moveId, mimetype: 'application/pdf' }])) as number;
  await client.call('account.move', 'message_post', [[moveId]], { body: note, attachment_ids: [id], message_type: 'comment', subtype_xmlid: 'mail.mt_note' });
}

/**
 * Records one payment on an invoice that is already in Odoo, the way Odoo's
 * Register Payment button does, in the journal the person picked (the ones
 * Odoo has: cash, bank, or one named for Venmo, a card reader...). The tag in
 * the memo finds it again, so a retry after a lost reply never pays twice.
 * Nothing goes for $0 or for more than the invoice still owes.
 */
export async function registerOdooPayment(client: OdooClient, invoiceId: number, journalId: number, cents: number, memo: string, tag: string, at: number = Date.now()): Promise<void> {
  if (await paymentThere(client, tag)) return;
  if (await invoiceSettled(client, invoiceId)) throw new Error('Odoo already shows this invoice as paid.');
  if (!(cents > 0)) throw new Error('Enter the amount first.');
  const owed = await invoiceOwed(client, invoiceId);
  if (owed !== undefined && cents > owed) throw new Error(`That is more than the ${formatMoney(owed)} the invoice still owes.`);
  const context = { active_model: 'account.move', active_ids: [invoiceId] };
  const wizard = (await client.call('account.payment.register', 'create', [{ amount: cents / 100, payment_date: localDay(at), journal_id: journalId, communication: [memo, tag].filter(Boolean).join(' ') }], { context })) as number;
  try {
    await client.call('account.payment.register', 'action_create_payments', [[wizard]], { context });
  } catch (e) {
    if (!/nothing left to pay|no payment registration is necessary/i.test(e instanceof Error ? e.message : String(e))) throw e;
  }
}
