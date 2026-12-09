import { productChanges, readProductPage, saveProductPage, setProductPhoto } from '../lib/odooProduct';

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
