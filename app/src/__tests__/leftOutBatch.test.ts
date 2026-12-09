import { listTaxes, productChanges, readProductPage } from '../lib/odooProduct';
import { setEmployeePhoto } from '../lib/odooProfile';
import { fetchDocTerm } from '../lib/odooTerms';

type Call = { model: string; method: string; args: unknown[] };
function fake(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  const client = {
    call: async (model: string, method: string, args: unknown[]) => {
      calls.push({ model, method, args });
      const a = answers[`${model}.${method}`];
      if (a instanceof Error) throw a;
      return a;
    },
  };
  return { client: client as never, calls };
}

describe('payment term on a quote or invoice', () => {
  it('reads the term and due date from an invoice', async () => {
    const f = fake({ 'account.move.read': [{ invoice_payment_term_id: [3, 'Net 30'], invoice_date_due: '2026-12-30' }] });
    expect(await fetchDocTerm(f.client, 'account.move', 8)).toEqual({ term: 'Net 30', due: '2026-12-30' });
    expect(f.calls[0].args).toEqual([[8]]);
  });
  it('reads a quote and says nothing when Odoo has none or refuses', async () => {
    expect(await fetchDocTerm(fake({ 'sale.order.read': [{ payment_term_id: false, validity_date: false }] }).client, 'sale.order', 1)).toBeNull();
    expect(await fetchDocTerm(fake({ 'sale.order.read': new Error('no') }).client, 'sale.order', 1)).toBeNull();
  });
});

describe('tax pickers', () => {
  const has = new Set(['taxes_id', 'supplier_taxes_id']);
  const was = { name: 'a', priceCents: 0, costCents: 0, categoryId: null, description: '', barcode: '', canSell: true, canBuy: true, salesTaxIds: [1], purchaseTaxIds: [], type: 'consu', code: '', uomId: null, storable: false, tracking: 'none', purchaseNote: '', pickingNote: '', weight: 0, volume: 0, leadDays: 0, routeIds: [] as number[], incomeAccountId: null, expenseAccountId: null };
  it('writes taxes only when the set changed, as Odoo\'s own ids', () => {
    expect(productChanges(was, { ...was, salesTaxIds: [1] }, has)).toEqual({});
    expect(productChanges(was, { ...was, salesTaxIds: [1, 4], purchaseTaxIds: [2] }, has)).toEqual({ taxes_id: [[6, 0, [1, 4]]], supplier_taxes_id: [[6, 0, [2]]] });
    expect(productChanges(was, { ...was, salesTaxIds: [] }, has)).toEqual({ taxes_id: [[6, 0, []]] });
  });
  it('lists Odoo taxes by use, empty when refused', async () => {
    const f = fake({ 'account.tax.search_read': [{ id: 1, name: 'Sales tax' }] });
    expect(await listTaxes(f.client, 'sale')).toEqual([{ id: 1, name: 'Sales tax' }]);
    expect(await listTaxes(fake({ 'account.tax.search_read': new Error('x') }).client, 'purchase')).toEqual([]);
  });
  it('reads the part\'s tax ids and its template for vendor rows', async () => {
    const f = fake({
      'product.product.fields_get': { name: {}, taxes_id: {}, supplier_taxes_id: {}, list_price: {} },
      'product.product.read': [{ id: 5, name: 'x', list_price: 1, taxes_id: [4, 1], supplier_taxes_id: [], product_tmpl_id: [9, 'x'] }],
      'account.tax.read': [],
      'product.supplierinfo.search_read': [],
      'stock.warehouse.orderpoint.search_read': [],
    });
    const p = await readProductPage(f.client, 5);
    expect(p.form.salesTaxIds).toEqual([1, 4]);
    expect(p.templateId).toBe(9);
  });
});

describe('worker photo', () => {
  it('writes the picture on the employee record, without the data URL prefix', async () => {
    const f = fake({ 'hr.employee.write': true });
    await setEmployeePhoto(f.client, 12, 'data:image/jpeg;base64,QUJD');
    expect(f.calls[0]).toMatchObject({ model: 'hr.employee', method: 'write', args: [[12], { image_1920: 'QUJD' }] });
  });
});
