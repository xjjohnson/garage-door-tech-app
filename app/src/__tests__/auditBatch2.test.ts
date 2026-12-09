import { ensureLot, forgetSerialChecks, needsSerial } from '../lib/odooSerials';
import { scrapPart } from '../lib/odooScrap';
import { FILTERS, hasWebsiteOrders } from '../lib/odooLists';
import { parseStock, StockStore } from '../lib/stock';
import { postPartsUsed } from '../lib/odooStock';

type Call = { model: string; method: string; args: unknown[]; kwargs?: Record<string, unknown> };
function fake(answers: Record<string, unknown | ((c: Call) => unknown)>) {
  const calls: Call[] = [];
  const client = {
    call: async (model: string, method: string, args: unknown[], kwargs?: Record<string, unknown>) => {
      const c = { model, method, args, kwargs };
      calls.push(c);
      const a = answers[`${model}.${method}`];
      if (a instanceof Error) throw a;
      return typeof a === 'function' ? (a as (c: Call) => unknown)(c) : a;
    },
  };
  return { client: client as never, calls };
}

beforeEach(() => forgetSerialChecks());

describe('serial numbers', () => {
  it('only a part tracked by serial asks, and an Odoo with no tracking never does', async () => {
    expect(await needsSerial(fake({ 'product.product.read': [{ tracking: 'serial' }] }).client, 1)).toBe(true);
    expect(await needsSerial(fake({ 'product.product.read': [{ tracking: 'none' }] }).client, 2)).toBe(false);
    expect(await needsSerial(fake({ 'product.product.read': [{ tracking: 'lot' }] }).client, 3)).toBe(false);
    expect(await needsSerial(fake({ 'product.product.read': new Error("Invalid field 'tracking'") }).client, 4)).toBe(false);
  });

  it('finds or makes the lot, and never makes a second', async () => {
    const have = fake({ 'stock.lot.search': [44] });
    expect(await ensureLot(have.client, 1, ' ABC123 ')).toBe(44);
    expect(have.calls.some((c) => c.method === 'create')).toBe(false);
    const none = fake({ 'stock.lot.search': [], 'stock.lot.create': 45 });
    expect(await ensureLot(none.client, 1, 'ABC123')).toBe(45);
    expect(none.calls[1].args[0]).toEqual({ name: 'ABC123', product_id: 1 });
    expect(await ensureLot(none.client, 1, '  ')).toBeNull();
  });

  it('the serial is in the job note and survives saving the stock', async () => {
    const f = fake({});
    await postPartsUsed(f.client, { model: 'fsm.order', id: 3 }, [{ name: 'Opener', qty: 1, serial: 'SN9' }, { name: 'Spring', qty: 2 }]);
    expect((f.calls[0].kwargs as { body: string }).body).toBe('Parts used from the truck (from the app): 1 × Opener (serial SN9), 2 × Spring');
    const store = { items: [], suppliers: [], used: [{ id: 'u1', itemId: 'i1', name: 'Opener', qty: 1, at: 5, serial: 'SN9', productId: 7 }] } as unknown as StockStore;
    expect(parseStock(JSON.stringify(store)).used?.[0]).toMatchObject({ serial: 'SN9', productId: 7 });
  });
});

describe('scrap', () => {
  it('scraps from the truck location with the part\'s unit, then validates', async () => {
    const f = fake({ 'product.product.read': [{ uom_id: [1, 'Units'] }], 'stock.scrap.create': 12 });
    await scrapPart(f.client, 9, 1, 33);
    expect(f.calls[1].args[0]).toEqual({ product_id: 9, scrap_qty: 1, location_id: 33, product_uom_id: 1 });
    expect(f.calls[2]).toMatchObject({ model: 'stock.scrap', method: 'action_validate', args: [[12]] });
  });
  it('shows Odoo\'s reason when it refuses', async () => {
    const f = fake({ 'product.product.read': [{}], 'stock.scrap.create': 12, 'stock.scrap.action_validate': new Error('You need to supply a Lot/Serial Number') });
    await expect(scrapPart(f.client, 9, 1, 33)).rejects.toThrow(/Lot\/Serial/);
  });
});

describe('From website filter', () => {
  it('is a quotation filter, offered only where sale.order has website_id', async () => {
    expect(FILTERS.quotations.some((f) => f.value === 'web')).toBe(true);
    expect(await hasWebsiteOrders(fake({ 'sale.order.fields_get': { website_id: {} } }).client)).toBe(true);
    expect(await hasWebsiteOrders(fake({ 'sale.order.fields_get': {} }).client)).toBe(false);
  });
});
