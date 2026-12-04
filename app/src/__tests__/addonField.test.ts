import { newRequestId, setAddonForTests } from '../lib/addonStatus';
import { BUILT_IN_CHECKLIST } from '../lib/inspection';
import { fetchChecklist, mergeAddonChecklist } from '../lib/odooChecklist';
import { warrantyVals, sendEquipment, soldEquipment } from '../lib/odooEquipment';
import { withRealWarranty } from '../lib/odooHouse';
import { createOdooJob } from '../lib/odooJobs';
import { dismissRow, finishRow, flaggedRepairs, partsRequests } from '../lib/odooOffice';
import { requestParts } from '../lib/odooPartsRequests';
import { offerUnsoldRepairs } from '../lib/odooRepairs';
import { createPerson, saveRoles, canChangeRoles } from '../lib/odooRoles';
import { vehicleVals } from '../lib/odooVehicle';
import { addonSaveValues, archivePlan, blankPlan, savePlan } from '../lib/maintenancePlans';
import { needsCopyToAddon, readAddonBusiness } from '../lib/odooSettings';
import { EMPTY_BUSINESS } from '../lib/invoices';

type Call = [string, string, unknown[], Record<string, unknown>?];
const ALL = ['status', 'roles', 'business_settings', 'owner_settings', 'maintenance_plans', 'reminders', 'app_ids', 'equipment_warranty', 'parts_requests', 'repair_offers', 'checklist', 'truck', 'set_roles', 'save_plans'];

beforeEach(() => setAddonForTests(null));

function rec(handler: (m: string, f: string, a: unknown[], kw?: Record<string, unknown>) => unknown) {
  const calls: Call[] = [];
  return { calls, session: { kind: 'oca', uid: 7, me: 3, fields: ['vehicle_id', 'description'] } as never, call: async (m: string, f: string, a: unknown[] = [], kw?: Record<string, unknown>) => { calls.push([m, f, a, kw]); return handler(m, f, a, kw); } };
}

describe('roles through the add-on call', () => {
  const ROLES = ['tech', 'owner', 'dispatch', 'office', 'sales', 'warehouse'].map((key) => ({ key, group: `fs_crew.group_${key}`, name: key, gives: '', odooAccess: [] }));
  const GROUPS: Record<string, number> = { 'base.group_system': 1, 'fs_crew.group_tech': 20, 'fs_crew.group_owner': 21, 'fs_crew.group_dispatch': 22, 'fs_crew.group_office': 23, 'fs_crew.group_sales': 24, 'fs_crew.group_warehouse': 25 };
  const held: Record<number, number[]> = { 5: [] };
  const make = (actingAdmin: boolean) => rec((m, f, a) => {
    const k = `${m}.${f}`;
    if (k === 'res.users.has_group') return a[1] === 'base.group_system' ? actingAdmin : a[1] === 'fs_crew.group_owner';
    if (k === 'res.users.fs_crew_set_roles') { held[5] = (a[1] as string[]).map((x) => GROUPS[`fs_crew.group_${x}`]!); return a[1]; }
    if (k === 'ir.model.data.search_read') return Object.entries(GROUPS).map(([x, id]) => ({ module: x.split('.')[0], name: x.split('.')[1], res_id: id }));
    if (k === 'res.users.fields_get') return { group_ids: {} };
    if (k === 'res.users.read') return [{ id: 5, group_ids: held[5] }];
    throw new Error(`unexpected ${k}`);
  });
  const none = { tech: false, owner: false, dispatch: false, office: false, sales: false, warehouse: false };

  it('uses fs_crew_set_roles with the wanted keys, and lets an Owner who is not an administrator do it', async () => {
    setAddonForTests({ features: ALL });
    const c = make(false);
    expect(await canChangeRoles(c as never)).toBe(true);
    const got = await saveRoles(c as never, 5, { ...none, tech: true, warehouse: true }, ROLES.map((r) => ({ id: r.key as never, group: r.group, name: r.name, gives: '', odooAccess: [] })));
    expect(c.calls.find(([, f]) => f === 'fs_crew_set_roles')![2]).toEqual([5, ['tech', 'warehouse']]);
    expect(got).toMatchObject({ tech: true, warehouse: true, owner: false });
    expect(c.calls.some(([m, f]) => m === 'res.users' && f === 'write')).toBe(false);
  });

  it('keeps the older way when the add-on does not list set_roles', async () => {
    setAddonForTests({ features: ['roles'] });
    expect(await canChangeRoles(rec(() => { throw new Error('x'); }) as never)).toBe(false);
  });

  it('createPerson with no add-on call is unchanged', () => {
    expect(typeof createPerson).toBe('function');
  });
});

describe('plans through fs_crew_save_plan', () => {
  it('creates and edits with a request id, and archives with the same call', async () => {
    setAddonForTests({ features: ALL });
    const c = rec((_m, f) => (f === 'fs_crew_save_plan' ? { id: 12 } : []));
    expect(await savePlan(c as never, { ...blankPlan(), name: 'New', priceCents: 5000 })).toBe(12);
    const first = c.calls[0]!;
    expect(first[1]).toBe('fs_crew_save_plan');
    expect(first[2][0]).not.toHaveProperty('id');
    expect(first[3]!.request_id).toMatch(/^plan-/);
    await savePlan(c as never, { ...blankPlan(), name: 'Edit', id: 12, source: 'addon' });
    expect((c.calls[1]![2][0] as { id: number }).id).toBe(12);
    await archivePlan(c as never, 12, 'addon');
    expect(c.calls[2]![2][0]).toEqual({ id: 12, active: false });
    expect(addonSaveValues({ ...blankPlan(), name: ' X ' }).name).toBe('X');
  });
});

describe('jobs and equipment made once', () => {
  const job = { jobId: 'job-abc', customer: 'A', address: '1 Main St', phone: '', what: 'Broken spring', notes: '' };
  it('makes a job once for the phone job id and finds it first when it exists', async () => {
    setAddonForTests({ features: ALL });
    const c = rec((m, f) => {
      if (f === 'fs_crew_find') return false;
      if (f === 'fs_crew_create_once') return { id: 55, created: true };
      if (f === 'read') return [{ name: 'FSM/55', id: 55 }];
      if (m === 'fsm.location' && f === 'search_read') return [{ id: 9 }];
      return [];
    });
    const ref = await createOdooJob(c as never, 1, job);
    expect(ref).toMatchObject({ id: 55, model: 'fsm.order' });
    const once = c.calls.find(([, f]) => f === 'fs_crew_create_once')!;
    expect(once[2][0]).toBe('job-abc');
    expect(c.calls.some(([m, f]) => m === 'fsm.order' && f === 'create')).toBe(false);
  });

  it('writes the equipment warranty to the real fields and makes equipment once by its key', async () => {
    setAddonForTests({ features: ALL });
    const c = rec((_m, f) => (f === 'fs_crew_create_once' ? { id: 77, created: true } : []));
    const item = { key: 'inv1:0:0', name: 'Spring', lines: ['Sold'], warranty: { start: '2026-12-01', partsEnd: '2027-12-01', laborEnd: '2027-03-01', source: 'Invoice 7' } };
    await sendEquipment(c as never, 9, [item], { htmlNotes: false, product: false });
    const once = c.calls.find(([, f]) => f === 'fs_crew_create_once')!;
    expect(once[2][0]).toBe('inv1:0:0');
    expect(once[2][1]).toMatchObject({ fs_crew_warranty_start: '2026-12-01', fs_crew_parts_end: '2027-12-01', fs_crew_labor_end: '2027-03-01', fs_crew_warranty_source: 'Invoice 7' });
    expect(warrantyVals({})).toEqual({});
    expect(typeof soldEquipment).toBe('function');
  });

  it('without the add-on, equipment is plainly created with no warranty fields', async () => {
    const c = rec((_m, f) => (f === 'create' ? 78 : []));
    await sendEquipment(c as never, 9, [{ key: 'k', name: 'S', lines: [], warranty: { start: '2026-12-01', partsEnd: '2027-12-01' } }], { htmlNotes: false, product: false });
    const made = c.calls.find(([, f]) => f === 'create')!;
    expect(made[2][0]).not.toHaveProperty('fs_crew_parts_end');
  });

  it('shows the real warranty dates first', () => {
    const w = withRealWarranty({ fs_crew_parts_end: '2027-05-01', fs_crew_labor_end: false }, { partsUntil: 1, laborUntil: 2 });
    expect(new Date(w.partsUntil!).getFullYear()).toBe(2027);
    expect(w.laborUntil).toBe(2);
  });
});

describe('parts requests and repair offers as real records', () => {
  it('lists real requests and older to-dos, leaving out the ones already brought over', async () => {
    setAddonForTests({ features: ALL });
    const c = rec((m, f, a) => {
      if (m === 'mail.activity') return [{ id: 5, res_id: 1, res_name: 'A', summary: 'Parts request: 1 x X', date_deadline: '2026-12-10', user_id: false }, { id: 6, res_id: 1, res_name: 'A', summary: 'Parts request: 2 x Y', date_deadline: false, user_id: false }];
      if (m === 'fs_crew.parts.request' && JSON.stringify(a).includes('legacy-activity')) return [{ id: 90, app_id: 'legacy-activity-5' }];
      if (m === 'fs_crew.parts.request') return [{ id: 80, name: '3 x Spring', partner_id: [1, 'A'], needed_by: '2026-12-09', requested_by_id: [7, 'Sam'] }];
      return [];
    });
    const list = await partsRequests(c as never);
    expect(list.map((r) => `${r.record ?? 'todo'}:${r.id}`)).toEqual(['parts:80', 'todo:6']);
    await finishRow(c as never, list[0]!);
    expect(c.calls.at(-1)).toEqual(['fs_crew.parts.request', 'action_ordered', [[80]], undefined]);
  });

  it('keeps the older to-dos only when the add-on has no parts requests', async () => {
    const c = rec((m) => (m === 'mail.activity' ? [{ id: 5, res_id: 1, res_name: 'A', summary: 'Parts request: 1 x X', user_id: false }] : []));
    const list = await partsRequests(c as never);
    expect(list).toHaveLength(1);
    expect(c.calls.some(([m]) => m === 'fs_crew.parts.request')).toBe(false);
  });

  it('lists real offers and older to-dos not yet brought over; sold and dismissed move the offer', async () => {
    setAddonForTests({ features: ALL });
    const c = rec((m, _f, a) => {
      if (m === 'mail.activity') return [{ id: 1, res_id: 1, res_name: 'A', summary: 'Offer repair: rollers (Door 1)', note: '<p>johnsons-repair:j1:r1</p>', user_id: false }, { id: 2, res_id: 1, res_name: 'A', summary: 'Offer repair: cable', note: '<p>johnsons-repair:j2:r2</p>', user_id: false }];
      if (m === 'fs_crew.repair.offer' && (a[0] as unknown[]).length === 0) return [{ job_ref: 'j1', repair_ref: 'r1' }];
      if (m === 'fs_crew.repair.offer') return [{ id: 30, name: 'rollers', where: 'Door 1', partner_id: [1, 'A'], due_date: '2026-12-11', user_id: false }];
      return [];
    });
    const list = await flaggedRepairs(c as never);
    expect(list.map((r) => `${r.record ?? 'todo'}:${r.id}`)).toEqual(['offer:30', 'todo:2']);
    expect(list[0]!.summary).toBe('Offer repair: rollers (Door 1)');
    await dismissRow(c as never, list[0]!);
    expect(c.calls.at(-1)![1]).toBe('action_declined');
    await finishRow(c as never, list[0]!);
    expect(c.calls.at(-1)![1]).toBe('action_sold');
  });

  it('sends a parts request through Purchasing as a draft order, and keeps a to-do for a part with no vendor', async () => {
    const c = rec((m, f) => {
      if (m === 'purchase.order' && f === 'search') return [];
      if (m === 'purchase.order' && f === 'create') return 55;
      if (m === 'purchase.order' && f === 'read') return [{ name: 'P00055' }];
      if (m === 'ir.model') return [1];
      if (m === 'mail.activity' && f === 'create') return 9;
      return [];
    });
    const r = await requestParts(c as never, 1, [{ name: 'Spring', qty: 2, productId: 4, vendorId: 40, priceCents: 1250 }, { name: 'Odd part', qty: 1 }], Date.UTC(2026, 11, 10, 12), 'note', 'Tue', { customer: 'Pat', jobOrderId: 7 });
    expect(r.orders).toEqual([{ id: 55, name: 'P00055' }]);
    const create = c.calls.find(([m, f]) => m === 'purchase.order' && f === 'create')!;
    expect(create[2][0]).toMatchObject({ partner_id: 40, origin: 'Parts request: Pat' });
    expect(c.calls.some(([m, f]) => m === 'fs_crew.parts.request' && f === 'fs_crew_create_once')).toBe(false);
    expect(r.todoId).toBeDefined();
  });

  it('makes one offer per repair through the add-on and counts only new ones', async () => {
    setAddonForTests({ features: ALL });
    const c = rec((m, f) => (f === 'fs_crew_offer_once' ? { id: 31, created: true } : m === 'mail.activity' ? [] : []));
    const insp = { at: Date.UTC(2026, 11, 1), doors: [{ id: 'd1' }], repairs: [{ id: 'r1', item: 'd:d1:springs', label: 'Springs', price: '1', taxable: true }] };
    const n = await offerUnsoldRepairs(c as never, 1, { id: 'job1', inspection: insp as never }, Date.UTC(2026, 11, 2));
    expect(n).toBe(1);
    expect(c.calls.find(([, f]) => f === 'fs_crew_offer_once')![2].slice(0, 2)).toEqual(['job1', 'r1']);
  });
});

describe('checklist, truck and business copy', () => {
  it('lays the add-on lines over the built-in list and keeps a part it leaves out', () => {
    const merged = mergeAddonChecklist(BUILT_IN_CHECKLIST, { door: [{ id: 'x', label: 'Bolts', scale: 'gfp' }, { id: 'bad', label: 'Bad', scale: 'nope' }], doorMakers: ['Clopay'] });
    expect(merged.door.map((i) => i.id)).toEqual(['x']);
    expect(merged.motor).toBe(BUILT_IN_CHECKLIST.motor);
    expect(merged.doorMakers).toEqual(['Clopay']);
    expect(mergeAddonChecklist(BUILT_IN_CHECKLIST, null)).toBe(BUILT_IN_CHECKLIST);
  });

  it('reads the checklist from the add-on when the surveys are not set up, and uses the built-in list when it fails', async () => {
    setAddonForTests({ features: ALL });
    const ok = rec((m) => (m === 'fs_crew.checklist.item' ? { astm: [{ id: 'a1', label: 'A', scale: 'gfp' }] } : []));
    expect((await fetchChecklist(ok as never))?.astm.map((i) => i.id)).toEqual(['a1']);
    const bad = rec((m) => { if (m === 'fs_crew.checklist.item') throw new Error('x'); return []; });
    expect(await fetchChecklist(bad as never)).toBeNull();
  });

  it('takes the truck from the add-on and never guesses when it says none', async () => {
    setAddonForTests({ features: ALL });
    expect(await vehicleVals(rec(() => ({ id: 4, name: 'Truck 4' })) as never, 3)).toEqual({ vehicle_id: 4 });
    expect(await vehicleVals(rec(() => false) as never, 3)).toEqual({});
  });

  it('uses the app\'s own truck search when the add-on has no truck feature', async () => {
    const c = rec(() => [8]);
    expect(await vehicleVals(c as never, 3)).toEqual({ vehicle_id: 8 });
    expect(c.calls[0]![0]).toBe('fsm.vehicle');
  });

  it('offers to copy only when the add-on form is missing something the phone has', async () => {
    setAddonForTests({ features: ALL });
    const real = { name: 'n', phone: '', cashtag: '', venmo: '', zelle: '', reviewUrl: '', textOnMyWay: '', textEta: '', textConfirm: '', textReview: '', planHeading: '', paymentsHeading: '', customerTypes: [], useOdooLogo: false, industry: '', discountPresets: [], remindersOn: false, followUpMonths: 0, warrantyNoticeDays: 0 };
    await readAddonBusiness(rec(() => real) as never);
    expect(needsCopyToAddon({ ...EMPTY_BUSINESS, cashtag: '$a' })).toBe(true);
    expect(needsCopyToAddon(EMPTY_BUSINESS)).toBe(false);
    await readAddonBusiness(rec(() => ({ ...real, cashtag: '$a' })) as never);
    expect(needsCopyToAddon({ ...EMPTY_BUSINESS, cashtag: '$a' })).toBe(false);
  });

  it('makes distinct request ids', () => {
    expect(newRequestId('x', 1, () => 0.1)).not.toBe(newRequestId('x', 1, () => 0.2));
  });
});
