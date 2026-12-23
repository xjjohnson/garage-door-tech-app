import { createInvoiceFromQuote, fetchExtras, fetchJobBilling, paymentJournals } from '../lib/odooRecord';
import { registerOdooPayment } from '../lib/odooSales';
import type { OdooClient } from '../lib/odoo';

type Row = Record<string, unknown>;
type Call = { model: string; method: string; args: unknown[]; kw: Row };

function fake(handlers: (model: string, method: string, args: unknown[], kw: Row) => unknown) {
  const calls: Call[] = [];
  const client = {
    call: async (model: string, method: string, args: unknown[], kw: Row = {}) => {
      calls.push({ model, method, args, kw });
      return handlers(model, method, args, kw);
    },
  } as unknown as OdooClient;
  return { client, calls };
}

describe('Odoo record extras', () => {
  it('reads an invoice: terms, payments, the quotation it came from, jobs and tax names', async () => {
    const { client } = fake((model, method) => {
      if (model === 'account.move' && method === 'read') return [{ id: 3, state: 'posted', invoice_payment_term_id: [1, '15 days'], invoice_user_id: [2, 'Justin'], invoice_origin: 'S00006 Johnsons x1', narration: '<p>Thanks!</p>', fsm_order_ids: [9] }];
      if (model === 'account.move.line') return [{ id: 11, tax_ids: [5] }];
      if (model === 'account.tax') return [{ id: 5, name: 'Sales tax' }];
      if (model === 'account.payment') return [{ id: 31, date: '2026-11-03', amount: 40, journal_id: [8, 'Venmo'] }];
      if (model === 'sale.order') return [{ id: 6, name: 'S00006', state: 'sale', amount_total: 158.99 }];
      if (model === 'fsm.order') return [{ id: 9, name: 'FO009', stage_id: [4, 'Completed'] }];
      return [];
    });
    const x = await fetchExtras(client, 'account.move', { id: 3, lines: [{ id: 11, label: 'Spring', qty: 1, unit: 100, subtotal: 100 }] });
    expect(x).toMatchObject({ terms: '15 days', salesperson: 'Justin', note: 'Thanks!', state: 'posted' });
    expect(x.taxByLine).toEqual({ 11: 'Sales tax' });
    expect(x.payments).toEqual([{ id: 31, at: expect.any(Number), amount: 4000, method: 'Venmo' }]);
    expect(x.quote).toMatchObject({ id: 6, name: 'S00006', status: 'Approved' });
    expect(x.jobs).toEqual([{ id: 9, name: 'FO009', status: 'Completed' }]);
  });

  it('shows less, not an error, when this Odoo lacks a field or a call fails', async () => {
    const { client } = fake((model, method) => {
      if (model === 'sale.order' && method === 'read') throw new Error('Invalid field');
      throw new Error('nope');
    });
    const x = await fetchExtras(client, 'sale.order', { id: 5, lines: [] });
    expect(x).toMatchObject({ payments: [], jobs: [], invoices: [], taxByLine: {} });
  });

  it("lists Odoo's cash and bank journals as the ways to pay", async () => {
    const { client, calls } = fake(() => [{ id: 7, name: 'Cash' }, { id: 8, name: 'Venmo' }]);
    expect(await paymentJournals(client)).toEqual([{ id: 7, name: 'Cash' }, { id: 8, name: 'Venmo' }]);
    expect(JSON.stringify(calls[0].args)).toContain('"bank","cash"');
  });
});

describe('registering a payment on an Odoo invoice', () => {
  const owedOdoo = (owed: number, state = 'not_paid', found = false) =>
    fake((model, method) => {
      if (model === 'account.payment' && method === 'search_read') return found ? [{ id: 1 }] : [];
      if (model === 'account.move' && method === 'read') return [{ amount_residual: owed, payment_state: state }];
      if (model === 'account.payment.register' && method === 'create') return 50;
      return true;
    });

  it('registers once, in the picked journal, tagged so a retry can find it', async () => {
    const { client, calls } = owedOdoo(100);
    await registerOdooPayment(client, 3, 8, 4000, 'Venmo', '[app abc]', Date.UTC(2026, 10, 12, 18));
    const create = calls.find((c) => c.method === 'create');
    expect(create?.args[0]).toMatchObject({ amount: 40, journal_id: 8, communication: 'Venmo [app abc]' });
    expect(calls.some((c) => c.method === 'action_create_payments')).toBe(true);
  });

  it('does nothing when the same tag is already in Odoo (a retry after a lost reply)', async () => {
    const { client, calls } = owedOdoo(100, 'not_paid', true);
    await registerOdooPayment(client, 3, 8, 4000, 'Venmo', '[app abc]');
    expect(calls.some((c) => c.model === 'account.payment.register')).toBe(false);
  });

  it('refuses $0, more than is owed, and an invoice that is already paid', async () => {
    await expect(registerOdooPayment(owedOdoo(100).client, 3, 8, 0, '', '[app a]')).rejects.toThrow(/amount/);
    await expect(registerOdooPayment(owedOdoo(100).client, 3, 8, 10001, '', '[app b]')).rejects.toThrow(/more than/);
    await expect(registerOdooPayment(owedOdoo(0, 'paid').client, 3, 8, 100, '', '[app c]')).rejects.toThrow(/already shows/);
  });
});

describe('quote actions and job billing', () => {
  it("makes the invoice with Odoo's Create Invoice wizard and returns the new one", async () => {
    let made = false;
    const { client, calls } = fake((model, method) => {
      if (model === 'sale.order' && method === 'read') return [{ id: 6, invoice_ids: made ? [20, 21] : [20] }];
      if (model === 'sale.advance.payment.inv' && method === 'create') return 5;
      if (model === 'sale.advance.payment.inv' && method === 'create_invoices') {
        made = true;
        return true;
      }
      return true;
    });
    expect(await createInvoiceFromQuote(client, 6)).toBe(21);
    expect(calls.find((c) => c.method === 'create')?.kw).toMatchObject({ context: { active_model: 'sale.order', active_ids: [6] } });
  });

  it("collects a job's quotation and invoices for its Billing card", async () => {
    const { client } = fake((model, method) => {
      if (model === 'fsm.order') return [{ id: 9, sale_id: [6, 'S00006'], invoice_ids: [20] }];
      if (model === 'sale.order') return [{ id: 6, name: 'S00006', state: 'sale', amount_total: 158.99, invoice_ids: [20, 21] }];
      if (model === 'account.move' && method === 'read') return [20, 21].map((id) => ({ id, name: `INV/${id}`, state: 'posted', payment_state: id === 20 ? 'paid' : 'not_paid', invoice_date_due: '2099-01-01', move_type: 'out_invoice', amount_total: 50 }));
      return [];
    });
    const b = await fetchJobBilling(client, 9, Date.UTC(2026, 11, 23));
    expect(b.quotes).toEqual([{ kind: 'quotations', id: 6, name: 'S00006', status: 'Approved', total: 15899 }]);
    expect(b.invoices.map((i) => [i.name, i.status])).toEqual([['INV/20', 'Paid'], ['INV/21', 'Not paid']]);
  });

  it('gives an empty card when Odoo has no Field Service', async () => {
    const { client } = fake(() => {
      throw new Error("Object fsm.order doesn't exist");
    });
    expect(await fetchJobBilling(client, 9)).toEqual({ quotes: [], invoices: [] });
  });
});
