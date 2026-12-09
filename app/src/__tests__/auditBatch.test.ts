import { attachBillPhoto, billInfo, makeBill, payBill, setBillRef } from '../lib/odooBills';
import { fetchPartnerTerm, fetchTerms, setPartnerTerm } from '../lib/odooTerms';
import { portalLink, quoteLinkText } from '../lib/odooShare';
import { sendJobSignature } from '../lib/odooJobs';

type Call = { model: string; method: string; args: unknown[]; kwargs?: Record<string, unknown> };
/** A recording fake: `answers` maps "model.method" to a reply or a function of the call. */
function fake(answers: Record<string, unknown | ((c: Call) => unknown)>, url = 'https://o.test') {
  const calls: Call[] = [];
  const client = {
    session: { url },
    call: async (model: string, method: string, args: unknown[], kwargs?: Record<string, unknown>) => {
      const c = { model, method, args, kwargs };
      calls.push(c);
      const a = answers[`${model}.${method}`];
      if (a instanceof Error) throw a;
      return typeof a === 'function' ? (a as (c: Call) => unknown)(c) : a;
    },
  };
  return { client, calls };
}

describe('vendor bills', () => {
  const po = { invoice_status: 'to invoice', invoice_ids: [] as number[] };
  it('makes a bill from a received order and returns the new bill', async () => {
    let made = false;
    const f = fake({
      'purchase.order.read': () => [{ ...po, invoice_status: made ? 'invoiced' : 'to invoice', invoice_ids: made ? [60] : [] }],
      'purchase.order.action_create_invoice': () => {
        made = true;
        return {};
      },
      'account.move.read': () => [{ id: 60, name: 'Draft', ref: '', state: 'draft', payment_state: 'not_paid', amount_total: 12.5 }],
    });
    expect(await makeBill(f.client as never, 5)).toBe(60);
    expect(f.calls.some((c) => c.method === 'action_create_invoice')).toBe(true);
  });

  it('refuses when nothing is waiting to be billed', async () => {
    const f = fake({ 'purchase.order.read': [{ invoice_status: 'no', invoice_ids: [] }] });
    await expect(makeBill(f.client as never, 5)).rejects.toThrow(/waiting to be billed/);
    expect(f.calls.some((c) => c.method === 'action_create_invoice')).toBe(false);
  });

  it('saves the supplier number with the bill date, and attaches the photo to the bill', async () => {
    const f = fake({});
    await setBillRef(f.client as never, 60, ' INV-77 ', '2026-12-09');
    expect(f.calls[0]).toMatchObject({ model: 'account.move', method: 'write', args: [[60], { ref: 'INV-77', invoice_date: '2026-12-09' }] });
    await attachBillPhoto(f.client as never, 60, 'data:image/jpeg;base64,AAAA');
    expect(f.calls[1].args[0]).toMatchObject({ res_model: 'account.move', res_id: 60, datas: 'AAAA' });
  });

  it('pays through Odoo\'s wizard after posting, and skips a bill already paid', async () => {
    const f = fake({ 'account.move.read': [{ state: 'draft', payment_state: 'not_paid' }], 'account.payment.register.create': 9 });
    await payBill(f.client as never, 60, 3, '2026-12-09');
    expect(f.calls.map((c) => `${c.model}.${c.method}`)).toEqual(['account.move.read', 'account.move.action_post', 'account.payment.register.create', 'account.payment.register.action_create_payments']);
    const paid = fake({ 'account.move.read': [{ state: 'posted', payment_state: 'paid' }] });
    await payBill(paid.client as never, 60, 3, '2026-12-09');
    expect(paid.calls).toHaveLength(1);
  });

  it('shows what Odoo says when a user lacks the right', async () => {
    const f = fake({ 'purchase.order.read': [po], 'purchase.order.action_create_invoice': new Error("You are not allowed to create 'Journal Entry' (account.move) records.") });
    await expect(makeBill(f.client as never, 5)).rejects.toThrow(/not allowed/);
  });

  it('lists existing bills with paid state', async () => {
    const f = fake({ 'purchase.order.read': [{ invoice_status: 'invoiced', invoice_ids: [60] }], 'account.move.read': [{ id: 60, name: 'BILL/1', ref: 'X', state: 'posted', payment_state: 'paid', amount_total: 10 }] });
    const i = await billInfo(f.client as never, 5);
    expect(i.canMake).toBe(false);
    expect(i.bills[0]).toMatchObject({ id: 60, paid: true, totalCents: 1000 });
  });
});

describe('payment terms', () => {
  it('reads Odoo\'s list and a customer\'s term, and sets or clears it', async () => {
    const f = fake({ 'account.payment.term.search_read': [{ id: 1, name: 'Net 30' }, { id: 2, name: 'Due on receipt' }], 'res.partner.read': [{ id: 7, property_payment_term_id: [1, 'Net 30'] }] });
    expect(await fetchTerms(f.client as never)).toEqual([{ id: 1, name: 'Net 30' }, { id: 2, name: 'Due on receipt' }]);
    expect(await fetchPartnerTerm(f.client as never, 7)).toEqual({ id: 1, name: 'Net 30' });
    await setPartnerTerm(f.client as never, 7, 2);
    await setPartnerTerm(f.client as never, 7, null);
    expect(f.calls[2].args).toEqual([[7], { property_payment_term_id: 2 }]);
    expect(f.calls[3].args).toEqual([[7], { property_payment_term_id: false }]);
  });

  it('no term set reads as null; an Odoo without the field or app reads as unknown or empty', async () => {
    expect(await fetchPartnerTerm(fake({ 'res.partner.read': [{ id: 7, property_payment_term_id: false }] }).client as never, 7)).toBeNull();
    expect(await fetchPartnerTerm(fake({ 'res.partner.read': [{ id: 7 }] }).client as never, 7)).toBeUndefined();
    expect(await fetchTerms(fake({ 'account.payment.term.search_read': new Error("Object account.payment.term doesn't exist") }).client as never)).toEqual([]);
  });
});

describe('customer links', () => {
  it('builds the full address from Odoo\'s relative portal path', async () => {
    const f = fake({ 'sale.order.get_portal_url': '/my/orders/5?access_token=abc' }, 'https://o.test/');
    expect(await portalLink(f.client as never, 'sale.order', 5)).toBe('https://o.test/my/orders/5?access_token=abc');
    expect(quoteLinkText('https://x', 'quote')).toContain('sign it');
    expect(quoteLinkText('https://x', 'invoice')).not.toContain('sign');
  });
  it('asks for the PDF form when wanted, and says nothing when Odoo has no link', async () => {
    const f = fake({ 'account.move.get_portal_url': false });
    expect(await portalLink(f.client as never, 'account.move', 5, { pdf: true })).toBeUndefined();
    expect(f.calls[0].kwargs).toEqual({ report_type: 'pdf', download: true });
  });
});

describe('job signature details', () => {
  it('writes who signed and when next to the picture when the fields exist, and skips them when not', async () => {
    const at = Date.UTC(2026, 11, 9, 15, 30, 0);
    const withFields = fake({ 'fsm.order.fields_get': { signature: {}, signed_by: {}, signed_on: {} } });
    expect(await sendJobSignature(withFields.client as never, { model: 'fsm.order', id: 4 }, 'PNG', { name: ' Pat Smith ', at })).toBe(true);
    expect(withFields.calls[1].args).toEqual([[4], { signature: 'PNG', signed_by: 'Pat Smith', signed_on: '2026-12-09 15:30:00' }]);
    const bare = fake({ 'fsm.order.fields_get': { signature: {} } });
    await sendJobSignature(bare.client as never, { model: 'fsm.order', id: 4 }, 'PNG', { name: 'Pat', at });
    expect(bare.calls[1].args).toEqual([[4], { signature: 'PNG' }]);
  });
});
