import { fetchAddressWork, workSummary } from '../lib/odooAddressWork';

const money = (c: number) => `$${(c / 100).toFixed(0)}`;
const NOW = new Date(2026, 11, 16, 12).getTime();

describe('fetchAddressWork', () => {
  it('groups posted invoices by delivery address and totals them', async () => {
    const calls: unknown[][] = [];
    const client = {
      session: { kind: 'oca' } as never,
      call: async (m: string, f: string, a: unknown[]) => {
        calls.push([m, f, a]);
        return [
          { id: 3, name: 'INV/3', invoice_date: '2026-10-04', amount_total: 640, amount_residual: 0, partner_shipping_id: [21, 'House'] },
          { id: 2, name: 'INV/2', invoice_date: '2026-08-02', amount_total: 600.5, amount_residual: 150, partner_shipping_id: [21, 'House'] },
          { id: 1, name: 'INV/1', invoice_date: '2026-03-09', amount_total: 100, amount_residual: 0, partner_shipping_id: [22, 'Other'] },
        ];
      },
    };
    const w = await fetchAddressWork(client, [21, 22, 23]);
    expect(calls[0][2]).toEqual([[['move_type', '=', 'out_invoice'], ['state', '=', 'posted'], ['partner_shipping_id', 'in', [21, 22, 23]]]]);
    expect(w[21].invoices.map((i) => [i.name, i.total, i.owed])).toEqual([['INV/3', 64000, 0], ['INV/2', 60050, 15000]]);
    expect(w[21].total).toBe(124050);
    expect(w[22].invoices).toHaveLength(1);
    expect(w[23]).toBeUndefined();
  });
  it('asks Odoo nothing when there are no addresses', async () => {
    const client = { session: { kind: 'oca' } as never, call: jest.fn() };
    expect(await fetchAddressWork(client, [])).toEqual({});
    expect(client.call).not.toHaveBeenCalled();
  });
});

describe('workSummary', () => {
  it('says how many invoices, the last date and the total', async () => {
    const client = { session: { kind: 'oca' } as never, call: async () => [{ id: 3, name: 'A', invoice_date: '2026-10-04', amount_total: 640, amount_residual: 0, partner_shipping_id: [21, 'x'] }, { id: 2, name: 'B', invoice_date: '2025-08-02', amount_total: 600, amount_residual: 0, partner_shipping_id: [21, 'x'] }] };
    const w = await fetchAddressWork(client, [21]);
    expect(workSummary(w[21], money, NOW)).toBe('2 invoices · last Oct 4 · $1240');
    expect(workSummary(undefined, money, NOW)).toBe('No invoices yet');
  });
});
