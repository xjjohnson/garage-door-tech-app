import { DEFAULT_FOLLOW_UP } from '../lib/followups';
import { equipmentReady, mergeNotes, orderLocation, sendEquipment, soldEquipment, warrantyLines } from '../lib/odooEquipment';

const inv = (lines: object[], over: object = {}) => ({ id: 'i1', number: '1004', createdAt: Date.UTC(2026, 10, 14, 12), tier: 'good' as const, lines: lines as never, warranty: { partsMonths: 12, laborDays: 90, tracked: [':Genie 2028 Opener', '2:Clopay 16x7 Door'] }, ...over });
const line = (label: string, productId?: number, qty = 1) => ({ label, cents: 100, taxable: true, ...(productId ? { productId } : {}), qty });

describe('soldEquipment', () => {
  it('makes a record for each part ticked as tracked, with the job warranty', () => {
    const items = soldEquipment(inv([line('Genie 2028 Opener'), line('Clopay 16x7 Door', 2), line('Door roller', 3)]), DEFAULT_FOLLOW_UP);
    expect(items.map((i) => [i.name, i.productId])).toEqual([['Genie 2028 Opener', undefined], ['Clopay 16x7 Door', 2]]);
    expect(items[0].lines[0]).toBe('Sold: Nov 14, 2026 (invoice 1004)');
    expect(items[0].lines.some((l) => l.startsWith('Warranty on parts until Nov 14, 2027'))).toBe(true);
    expect(items[0].lines.some((l) => l.startsWith('Warranty on labor until Feb 12, 2027'))).toBe(true);
  });
  it("uses Odoo's invoice number once the invoice is in Odoo", () => {
    const items = soldEquipment(inv([line('Genie 2028 Opener')], { odoo: { id: 5, name: '26-11-06' } }), DEFAULT_FOLLOW_UP);
    expect(items[0].lines[0]).toBe('Sold: Nov 14, 2026 (invoice 26-11-06)');
    expect(items[0].lines.some((l) => l.includes('(invoice 26-11-06)'))).toBe(true);
  });
  it('makes one per unit', () => {
    expect(soldEquipment(inv([line('Genie 2028 Opener', undefined, 2)]), DEFAULT_FOLLOW_UP).map((i) => i.name)).toEqual(['Genie 2028 Opener 1', 'Genie 2028 Opener 2']);
  });
  it('has nothing when nothing is ticked', () => {
    expect(soldEquipment(inv([line('Genie 2028 Opener')], { warranty: { partsMonths: 12 } }), DEFAULT_FOLLOW_UP)).toEqual([]);
  });
});

describe('warrantyLines', () => {
  it('writes lines only for what is covered', () => {
    expect(warrantyLines({ partsUntil: null, laborUntil: null })).toEqual([]);
    expect(warrantyLines({ partsUntil: null, laborUntil: Date.UTC(2027, 5, 15, 12) })[0]).toMatch(/^Warranty on labor until Jun 15, 2027/);
  });
});

describe('mergeNotes', () => {
  const item = { key: 'd-1', lines: ['Sold: x'] };
  it('adds the block after notes typed in Odoo and replaces only its own block later', () => {
    const first = mergeNotes('Gate code 1234', item);
    expect(first.startsWith('Gate code 1234')).toBe(true);
    const next = mergeNotes(first, { key: 'd-1', lines: ['Warranty: y'] });
    expect(next).toContain('Gate code 1234');
    expect(next).toContain('Warranty: y');
    expect(next).not.toContain('Sold: x');
  });
});

describe('sending to Odoo', () => {
  it('skips Odoo without equipment', async () => {
    expect(await equipmentReady({ call: async () => { throw new Error("Object fsm.equipment doesn't exist"); } })).toBeNull();
  });
  it('updates a record found by its key and creates the rest with the product', async () => {
    const calls: [string, string, unknown[]][] = [];
    const items = soldEquipment(inv([line('Genie 2028 Opener'), line('Clopay 16x7 Door', 2)]), DEFAULT_FOLLOW_UP);
    const rows = [{ id: 9, name: 'old name', notes: `Gate code 1234\n--- Johnsons app ---\njohnsons-equipment:${items[0].key}\nSold: old\n--- end ---` }];
    const client = {
      call: async (model: string, method: string, args: unknown[]) => {
        calls.push([model, method, args]);
        if (model === 'fsm.order' && method === 'read') return [{ location_id: [77, 'Oak St'] }];
        if (method === 'search_read') return rows;
        return 1;
      },
    };
    expect(await orderLocation(client, 5)).toBe(77);
    expect(await sendEquipment(client, 77, items, { htmlNotes: false, product: true })).toBe(2);
    const write = calls.find((c) => c[1] === 'write')!;
    expect(write[2][0]).toEqual([9]);
    expect((write[2][1] as { notes: string }).notes).toContain('Gate code 1234');
    expect((write[2][1] as { notes: string }).notes).not.toContain('Sold: old');
    const create = calls.find((c) => c[1] === 'create')!;
    expect(create[2][0]).toMatchObject({ name: 'Clopay 16x7 Door', location_id: 77, product_id: 2 });
  });
});

describe('sendEquipment with a name already taken', () => {
  const item = { key: 'i1:0:0', name: 'Genie Opener', lines: ['Sold'] };
  it('takes over a same-named record on the house instead of making another', async () => {
    const calls: unknown[][] = [];
    const client = { call: async (m: string, f: string, a: unknown[]) => { calls.push([m, f, a]); return f === 'search_read' ? [{ id: 4, name: 'genie opener', notes: 'Old note' }] : true; } };
    expect(await sendEquipment(client as never, 77, [item], { htmlNotes: false, product: false })).toBe(1);
    expect(calls.some((c) => c[1] === 'create')).toBe(false);
    expect(calls.find((c) => c[1] === 'write')![2]).toEqual([[4], expect.objectContaining({ notes: expect.stringContaining('Old note') })]);
  });
  it('makes it again under a numbered name when Odoo says the name exists', async () => {
    const names: string[] = [];
    const client = { call: async (m: string, f: string, a: unknown[]) => {
      if (f === 'search_read') return [];
      if (f === 'create') { const n = (a[0] as { name: string }).name; names.push(n); if (names.length === 1) throw new Error('Equipment name already exists!'); return 9; }
      return true;
    } };
    expect(await sendEquipment(client as never, 77, [item], { htmlNotes: false, product: false })).toBe(1);
    expect(names).toHaveLength(2);
    expect(names[1]).not.toBe(names[0]);
  });
});

describe('serial numbers on equipment', () => {
  const withSerials = (serials: Record<string, string>, qty = 1) => soldEquipment(inv([line('Genie 2028 Opener', 7, qty)], { warranty: { partsMonths: 12, tracked: ['7:Genie 2028 Opener'], serials } }), DEFAULT_FOLLOW_UP);
  it('puts the typed serial on the item and in its notes, one per unit', () => {
    const one = withSerials({ '7:Genie 2028 Opener': 'AB123' });
    expect(one[0].serial).toBe('AB123');
    expect(one[0].lines).toContain('Serial: AB123');
    const two = withSerials({ '7:Genie 2028 Opener': 'A1, B2' }, 2);
    expect(two.map((i) => i.serial)).toEqual(['A1', 'B2']);
  });
  it("writes the lot to the equipment's Serial # when this Odoo has it", async () => {
    const calls: unknown[][] = [];
    const client = { call: async (m: string, f: string, a: unknown[]) => { calls.push([m, f, a]); if (f === 'search_read') return []; if (m === 'stock.lot' && f === 'search') return []; if (f === 'create') return m === 'stock.lot' ? 55 : 9; return true; } };
    await sendEquipment(client as never, 77, withSerials({ '7:Genie 2028 Opener': 'AB123' }), { htmlNotes: false, product: true, lot: true });
    expect((calls.find((c) => c[0] === 'fsm.equipment' && c[1] === 'create')![2] as unknown[])[0]).toMatchObject({ lot_id: 55, product_id: 7 });
  });
  it('keeps the serial in the notes only when this Odoo has no Serial #', async () => {
    const calls: unknown[][] = [];
    const client = { call: async (m: string, f: string, a: unknown[]) => { calls.push([m, f, a]); return f === 'search_read' ? [] : 9; } };
    await sendEquipment(client as never, 77, withSerials({ '7:Genie 2028 Opener': 'AB123' }), { htmlNotes: false, product: true });
    const vals = (calls.find((c) => c[1] === 'create')![2] as unknown[])[0] as { notes: string; lot_id?: number };
    expect(vals.lot_id).toBeUndefined();
    expect(vals.notes).toContain('Serial: AB123');
  });
});
