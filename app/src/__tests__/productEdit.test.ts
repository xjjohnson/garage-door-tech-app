import { productChanges, readProductOverview, setProductActive, readProductPage, saveProductPage, setProductPhoto } from '../lib/odooProduct';

type Call = { model: string; method: string; args: unknown[] };
function fake(answers: Record<string, unknown | ((c: Call) => unknown)>) {
  const calls: Call[] = [];
  const client = {
    call: async (model: string, method: string, args: unknown[]) => {
      const c = { model, method, args };
      calls.push(c);
      const a = answers[`${model}.${method}`];
      if (a instanceof Error) throw a;
      return typeof a === 'function' ? (a as (c: Call) => unknown)(c) : a;
    },
  };
  return { client: client as never, calls };
}

const HAVE = { name: {}, list_price: {}, standard_price: {}, categ_id: {}, description_sale: {}, barcode: {}, sale_ok: {}, purchase_ok: {}, taxes_id: {}, supplier_taxes_id: {}, qty_available: {}, image_128: {} };
const ROW = { id: 5, name: 'Torsion spring', list_price: 60, standard_price: 31.5, categ_id: [2, 'Springs'], description_sale: 'Left wound', barcode: '123', sale_ok: true, purchase_ok: true, taxes_id: [1], supplier_taxes_id: [], qty_available: 4, image_128: 'AAA', product_tmpl_id: [9, 'x'] };

const answers = () => ({
  'product.product.fields_get': HAVE,
  'product.product.read': [ROW],
  'account.tax.read': [{ name: 'Sales tax' }],
  'product.supplierinfo.search_read': [],
  'stock.warehouse.orderpoint.search_read': [{ id: 70, product_min_qty: 2, product_max_qty: 6 }],
});

describe('product edit page', () => {
  it('reads a part with taxes, on hand, photo and reorder levels', async () => {
    const f = fake(answers());
    const p = await readProductPage(f.client, 5);
    expect(p.form).toMatchObject({ name: 'Torsion spring', priceCents: 6000, costCents: 3150, categoryId: 2, barcode: '123', canSell: true });
    expect(p.salesTaxes).toEqual(['Sales tax']);
    expect(p.onHand).toBe(4);
    expect(p.hasPhoto).toBe(true);
    expect(p.reorder).toEqual({ id: 70, min: 2, max: 6 });
  });

  it('sends only what changed, one field at a time, and nothing when nothing changed', async () => {
    const f = fake(answers());
    const p = await readProductPage(f.client, 5);
    expect(productChanges(p.form, p.form, p.has)).toEqual({});
    expect(await saveProductPage(f.client, p, p.form, { min: 2, max: 6 })).toBe(0);
    expect(f.calls.some((c) => c.method === 'write')).toBe(false);
    const n = await saveProductPage(f.client, p, { ...p.form, priceCents: 6500, barcode: '' }, { min: 3, max: 6 });
    expect(n).toBe(3);
    const writes = f.calls.filter((c) => c.method === 'write');
    expect(writes[0]).toMatchObject({ model: 'product.product', args: [[5], { list_price: 65, barcode: false }] });
    expect(writes[1]).toMatchObject({ model: 'stock.warehouse.orderpoint', args: [[70], { product_min_qty: 3, product_max_qty: 6 }] });
  });

  it('hides fields this Odoo lacks and skips them on save', async () => {
    const f = fake({ ...answers(), 'product.product.fields_get': { name: {}, list_price: {}, standard_price: {} }, 'product.product.read': [{ id: 5, name: 'Part', list_price: 1, standard_price: 1, product_tmpl_id: [9, 'x'] }], 'stock.warehouse.orderpoint.search_read': new Error('no Inventory') });
    const p = await readProductPage(f.client, 5);
    expect(p.has.has('sale_ok')).toBe(false);
    expect(p.reorder).toBeNull();
    expect(productChanges(p.form, { ...p.form, canSell: false, description: 'x' }, p.has)).toEqual({});
  });

  it('writes the photo as the part\'s picture', async () => {
    const f = fake({});
    await setProductPhoto(f.client, 5, 'data:image/jpeg;base64,QUJD');
    expect(f.calls[0].args).toEqual([[5], { image_1920: 'QUJD' }]);
  });

  it('shows Odoo\'s refusal for a user without the right', async () => {
    const f = fake({ ...answers(), 'product.product.write': new Error("You are not allowed to modify 'Product' (product.product) records.") });
    const p = await readProductPage(f.client, 5);
    await expect(saveProductPage(f.client, p, { ...p.form, priceCents: 1 })).rejects.toThrow(/not allowed/);
  });
});

describe('full part page fields', () => {
  const HAVE2 = { ...HAVE, type: {}, default_code: {}, uom_id: {}, is_storable: {}, tracking: {}, description_purchase: {}, description_picking: {}, weight: {}, volume: {}, sale_delay: {}, active: {}, route_ids: {}, property_account_income_id: {}, property_account_expense_id: {} };
  const ROW2 = { ...ROW, type: 'consu', default_code: 'TS1', uom_id: [1, 'Units'], is_storable: true, tracking: 'none', route_ids: [4], active: true };
  it('reads and writes the new fields as Odoo names them', async () => {
    const f = fake({ ...answers(), 'product.product.fields_get': HAVE2, 'product.product.read': [ROW2] });
    const p = await readProductPage(f.client, 5);
    expect(p.form).toMatchObject({ type: 'consu', code: 'TS1', uomId: 1, storable: true, routeIds: [4] });
    const out = productChanges(p.form, { ...p.form, type: 'service', code: '', tracking: 'serial', routeIds: [2, 4], incomeAccountId: 39 }, p.has);
    expect(out).toEqual({ type: 'service', default_code: false, tracking: 'serial', route_ids: [[6, 0, [2, 4]]], property_account_income_id: 39 });
  });
  it('reads the overview with whatever Odoo gives and archives one part', async () => {
    const f = fake({
      'product.product.fields_get': { qty_available: {}, sales_count: {} },
      'product.product.read': [{ qty_available: 4, sales_count: 7 }],
      'stock.move.line.search_read': [{ date: '2026-12-01 10:00:00', location_id: [1, 'Vendors'], location_dest_id: [2, 'Stock'], quantity: 3, reference: 'WH/IN/1' }],
      'sale.order.template.line.search_read': [{ sale_order_template_id: [1, 'Spring · Good'] }, { sale_order_template_id: [1, 'Spring · Good'] }],
      'stock.quant.search_read': [{ location_id: [2, 'Stock'], quantity: 4 }],
    });
    const o = await readProductOverview(f.client, 5);
    expect(o).toMatchObject({ onHand: 4, sold: 7, free: null, templates: ['Spring · Good'], locations: [{ name: 'Stock', qty: 4 }] });
    expect(o.moves[0]).toMatchObject({ date: '2026-12-01', qty: 3 });
    await setProductActive(f.client, 5, false);
    expect(f.calls.find((c) => c.method === 'write')).toMatchObject({ args: [[5], { active: false }] });
  });
});
