import { linkJobs, namedAfterHouse, type Customer } from '../lib/customers';
import { DEFAULT_MATCH_FORM } from '../lib/forms';
import { createJob, parseJobs, type Job } from '../lib/jobs';
import { pullSchedule } from '../lib/odooJobs';
import { orderToTask } from '../lib/odooRows';

const order = { id: 35, name: 'FO025', location_id: [9, '55 Oak Ave'], scheduled_date_start: '2026-12-23 15:00:00', stage_id: [1, 'New'] };
const house = { id: 9, name: '55 Oak Ave', street: '55 Oak Ave', city: 'Waco', zip: '76701', phone: false, owner_id: [48, 'Pat Lee'] };
const owner = { id: 48, name: 'Pat Lee', phone: '555-010-7777' };
const job = (over: Partial<Job> = {}): Job => ({ ...createJob({ mode: 'match', form: DEFAULT_MATCH_FORM }, { customer: 'Pat Lee', address: '55 Oak Ave', phone: '', notes: '' }, { title: '' }, 1000, 'j1'), ...over }) as Job;
const cust = (over: Partial<Customer>): Customer => ({ id: 'c1', name: 'Pat Lee', phone: '', email: '', address: '', notes: '', createdAt: 1, updatedAt: 5, ...over });

describe('whose job it is, for a job from Odoo', () => {
  it("takes the name and phone of the house's owner, not the house", () => {
    const t = orderToTask(order, [house], [owner]);
    expect(t).toEqual(expect.objectContaining({ customer: 'Pat Lee', customerId: 48, place: '55 Oak Ave', phone: '555-010-7777' }));
    expect(t.address).toContain('55 Oak Ave');
  });

  it("keeps the owner's name when Odoo won't show the contact, and the house's own phone first", () => {
    expect(orderToTask(order, [house]).customer).toBe('Pat Lee');
    expect(orderToTask(order, [{ ...house, phone: '555-010-1111' }], [owner]).phone).toBe('555-010-1111');
  });

  it("falls back to the house's name when it has no owner", () => {
    const t = orderToTask(order, [{ ...house, owner_id: false }]);
    expect(t.customer).toBe('55 Oak Ave');
    expect(t.customerId).toBeUndefined();
  });

  it('puts the customer on the visits it pulls', () => {
    const { add } = pullSchedule([], [orderToTask(order, [house], [owner])], new Set(), 1);
    expect(add[0]).toEqual(expect.objectContaining({ name: 'Pat Lee', partnerId: 48, phone: '555-010-7777' }));
  });
});

describe('linking it to a customer on the phone', () => {
  it('uses the customer already tied to that Odoo contact, even under another name', () => {
    const r = linkJobs([job({ partnerId: 48 })], [cust({ id: 'odoo-48', name: 'Patricia Lee', odooId: 48 })], 9);
    expect(r.links).toEqual({ j1: 'odoo-48' });
    expect(r.customers).toHaveLength(1);
  });

  it('ties a phone-only customer of the same name to the contact', () => {
    const r = linkJobs([job({ partnerId: 48 })], [cust({})], 9);
    expect(r.customers).toEqual([expect.objectContaining({ id: 'c1', odooId: 48 })]);
  });

  it('never takes a customer with the same name who is another Odoo contact', () => {
    const r = linkJobs([job({ partnerId: 48 })], [cust({ odooId: 7 })], 9);
    expect(r.links.j1).toBe('odoo-48');
    // Already has its Odoo id, so nothing makes a second contact for it.
    expect(r.customers.find((c) => c.id === 'odoo-48')?.odooId).toBe(48);
  });

  it("keeps the contact's id when the job is saved and read back", () => {
    expect(parseJobs(JSON.stringify([job({ partnerId: 48 })]))[0].partnerId).toBe(48);
  });
});

describe('jobs opened before the fix', () => {
  const t = orderToTask(order, [house], [owner]);
  it('spots the one named after its house, and leaves a typed name alone', () => {
    expect(namedAfterHouse({ customer: '55 Oak Ave' }, t)).toBe(true);
    expect(namedAfterHouse({ customer: 'Pat L.' }, t)).toBe(false);
    expect(namedAfterHouse({ customer: '55 Oak Ave', partnerId: 48 }, t)).toBe(false);
  });
});
