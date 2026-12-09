import { Customer } from '../lib/customers';
import { finishCustomerSync, keepMine, planCustomerSync, takeOdoos, OdooPartner } from '../lib/customerSync';
import { parseCustomers } from '../lib/customers';
import { Fetch, insecurePublicHost, OdooClient, OdooError } from '../lib/odoo';

const snap = { name: 'Pat', phone: '555-1', email: '', address: '1 Oak', notes: '' };
const cust = (over: Partial<Customer> = {}): Customer => ({ id: 'c1', ...snap, createdAt: 1, updatedAt: 100, odooId: 7, syncedAt: 50, odooSnap: snap, ...over });
const partner = (over: Partial<OdooPartner> = {}): OdooPartner => ({ id: 7, ...snap, changedAt: 80, ...over });

describe('customer edits vs changes made in Odoo', () => {
  it('an edit nobody else touched is sent as before', () => {
    const plan = planCustomerSync([cust({ phone: '555-2' })], [partner()], 1000);
    expect(plan.toWrite).toEqual([{ odooId: 7, customerId: 'c1', fields: { phone: '555-2' } }]);
    expect(plan.conflicts).toEqual([]);
  });

  it('Odoo changed a different field: the edit still goes', () => {
    const plan = planCustomerSync([cust({ phone: '555-2' })], [partner({ email: 'p@x.test', changedAt: 90 })], 1000);
    expect(plan.toWrite).toHaveLength(1);
    expect(plan.conflicts).toEqual([]);
  });

  it('the same field changed on both sides is held, not sent, and nothing is overwritten', () => {
    const plan = planCustomerSync([cust({ phone: '555-2' })], [partner({ phone: '555-9', changedAt: 90 })], 1000);
    expect(plan.toWrite).toEqual([]);
    expect(plan.conflicts).toEqual(['c1']);
    const c = plan.customers[0];
    expect(c.phone).toBe('555-2');
    expect(c.needsLook).toMatchObject({ fields: ['phone'], odoo: { phone: '555-9' } });
    // Still held on the next pass, with Odoo's latest on hand.
    const again = planCustomerSync([c], [partner({ phone: '555-9', changedAt: 90 })], 2000);
    expect(again.toWrite).toEqual([]);
  });

  it('both sides made the same change: nothing to decide', () => {
    const plan = planCustomerSync([cust({ phone: '555-2' })], [partner({ phone: '555-2', changedAt: 90 })], 1000);
    expect(plan.conflicts).toEqual([]);
  });

  it('Keep mine sends the edit on the next sync; Use Odoo\'s drops it', () => {
    const held = planCustomerSync([cust({ phone: '555-2' })], [partner({ phone: '555-9', changedAt: 90 })], 1000).customers[0];
    const mine = keepMine(held);
    expect(mine.needsLook).toBeUndefined();
    const next = planCustomerSync([mine], [partner({ phone: '555-9', changedAt: 90 })], 2000);
    expect(next.toWrite).toEqual([{ odooId: 7, customerId: 'c1', fields: { phone: '555-2' } }]);
    const theirs = takeOdoos(held, 3000);
    expect(theirs).toMatchObject({ phone: '555-9', updatedAt: 3000, syncedAt: 3000 });
    expect(theirs.needsLook).toBeUndefined();
    expect(planCustomerSync([theirs], [partner({ phone: '555-9', changedAt: 90 })], 4000).toWrite).toEqual([]);
  });

  it('old rows with no snapshot behave as before (sent)', () => {
    const plan = planCustomerSync([cust({ phone: '555-2', odooSnap: undefined })], [partner({ phone: '555-9', changedAt: 90 })], 1000);
    expect(plan.toWrite).toHaveLength(1);
    expect(plan.conflicts).toEqual([]);
  });

  it('after a send the snapshot is what was sent, so the next edit is not a false clash', () => {
    const before = [cust({ phone: '555-2' })];
    const plan = planCustomerSync(before, [partner()], 1000);
    const out = finishCustomerSync(before, before, plan, {});
    expect(out[0].odooSnap?.phone).toBe('555-2');
  });

  it('the snapshot and the hold survive saving', () => {
    const held = planCustomerSync([cust({ phone: '555-2' })], [partner({ phone: '555-9', changedAt: 90 })], 1000).customers[0];
    const back = parseCustomers(JSON.stringify([held]))[0];
    expect(back.odooSnap).toEqual(snap);
    expect(back.needsLook?.fields).toEqual(['phone']);
  });
});

describe('plain http', () => {
  it.each([
    ['http://odoo.example.com', true],
    ['http://203.0.113.5:8069', true],
    ['http://192.168.1.20:8069', false],
    ['http://10.0.0.5', false],
    ['http://localhost:8069', false],
    ['http://odoo.local', false],
    ['http://myodoo', false],
    ['https://odoo.example.com', false],
  ])('%s', (url, bad) => expect(insecurePublicHost(url)).toBe(bad));

  it('sign-in refuses it before anything is sent', async () => {
    const fetchFn = jest.fn();
    await expect(OdooClient.signIn(fetchFn as unknown as Fetch, { url: 'http://odoo.example.com', db: 'd', login: 'a@b.c' }, 'k')).rejects.toBeInstanceOf(OdooError);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('reads and a web page instead of Odoo', () => {
  const session = { url: 'https://o.test', db: 'd', login: 'a', uid: 2, name: '', kind: 'none', me: 2, fsm: false, assignField: 'user_ids', fields: [], apps: { products: false, sales: false, invoicing: false }, productFields: [], route: 'jsonrpc' } as never;
  const make = () => {
    let n = 0;
    const fetchFn: Fetch = async () => {
      n++;
      return { ok: true, status: 200, json: async () => { if (n === 1) throw new Error('<html>'); return { result: [] }; } };
    };
    return { fetchFn, count: () => n };
  };
  it('a read is asked once more', async () => {
    const s = make();
    expect(await new OdooClient(s.fetchFn, session, 'k').call('res.partner', 'search_read', [[]])).toEqual([]);
    expect(s.count()).toBe(2);
  });
  it('a write is never asked twice', async () => {
    const s = make();
    await expect(new OdooClient(s.fetchFn, session, 'k').call('res.partner', 'write', [[1], {}])).rejects.toBeInstanceOf(OdooError);
    expect(s.count()).toBe(1);
  });
});
