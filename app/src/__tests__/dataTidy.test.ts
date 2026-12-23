import { addAddress, saveAddress, splitStreet } from '../lib/odooContacts';
import { OdooClient } from '../lib/odoo';
import { shiftWarning, Shift } from '../lib/worklog';

const H = 3600_000;
const shift = (id: string, start: number, end?: number): Shift => ({ id, start, end, note: '', updatedAt: 0 });

describe('splitting a street into city and zip', () => {
  it('works outside Texas', () => {
    expect(splitStreet('55 Oak Ave, Dayton, OH 45402')).toEqual({ street: '55 Oak Ave', street2: '', city: 'Dayton', zip: '45402' });
    expect(splitStreet('9 Elm St, Suite 4, Tulsa, OK 74101')).toEqual({ street: '9 Elm St', street2: 'Suite 4', city: 'Tulsa', zip: '74101' });
  });
  it('still works for Texas and leaves odd lines alone', () => {
    expect(splitStreet('1300 Main St, Kyle, TX 78640')).toEqual({ street: '1300 Main St', street2: '', city: 'Kyle', zip: '78640' });
    expect(splitStreet('Smith Plaza, Building B', '78640')).toBeNull();
  });
});

describe('blank contacts and names', () => {
  const noCalls = { call: async () => { throw new Error('should not be called'); } };
  const blank = { type: 'delivery' as const, name: ' ', address: '', phone: '', email: '' };
  it('does not make or save an address with nothing in it', async () => {
    await expect(addAddress(noCalls as never, 1, blank)).rejects.toThrow(/name or an address/);
    await expect(saveAddress(noCalls as never, 1, blank)).rejects.toThrow(/name or an address/);
  });
  it('trims a customer name, and never sends a blank one', async () => {
    const calls: [string, string, unknown[]][] = [];
    const c = Object.create(OdooClient.prototype) as OdooClient;
    (c as unknown as { call: unknown }).call = async (m: string, method: string, args: unknown[]) => (calls.push([m, method, args]), method === 'create' ? 5 : true);
    (c as unknown as { partnerFields: unknown }).partnerFields = async () => [];
    await c.writePartner(3, { name: '  ', phone: ' 555 ' });
    expect(calls[0][2]).toEqual([[3], { phone: '555' }]);
    await c.writePartner(3, { name: ' Sam  ' });
    expect(calls[1][2]).toEqual([[3], { name: 'Sam' }]);
    await expect(c.createPartner({ name: '  ', phone: '', email: '', address: '', notes: '' } as never)).rejects.toThrow(/needs a name/);
  });
});

describe('time clock warnings', () => {
  it('flags a day over 16 hours and days that overlap', () => {
    const a = shift('a', 0, 30 * H);
    expect(shiftWarning(a, [a], 31 * H)).toMatch(/over 16 hours/);
    const b = shift('b', 8 * H, 12 * H);
    const c = shift('c', 10 * H, 14 * H);
    expect(shiftWarning(b, [b, c], 20 * H)).toMatch(/overlaps/);
    expect(shiftWarning(shift('d', 0, 8 * H), [shift('d', 0, 8 * H), shift('e', 9 * H, 12 * H)], 20 * H)).toBeUndefined();
  });
});
