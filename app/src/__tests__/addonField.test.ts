import { newRequestId, setAddonForTests } from '../lib/addonStatus';
import { warrantyVals, sendEquipment, soldEquipment } from '../lib/odooEquipment';
import { withRealWarranty } from '../lib/odooHouse';
import { createOdooJob } from '../lib/odooJobs';
import { requestParts } from '../lib/odooPartsRequests';
import { vehicleVals } from '../lib/odooVehicle';
import { addonSaveValues, archivePlan, blankPlan, savePlan } from '../lib/maintenancePlans';

type Call = [string, string, unknown[], Record<string, unknown>?];
const ALL = ['status', 'maintenance_plans', 'request_ids', 'equipment_warranty', 'save_plans'];

beforeEach(() => setAddonForTests(null));

function rec(handler: (m: string, f: string, a: unknown[], kw?: Record<string, unknown>) => unknown) {
  const calls: Call[] = [];
  return { calls, session: { kind: 'oca', uid: 7, me: 3, fields: ['vehicle_id', 'description'] } as never, call: async (m: string, f: string, a: unknown[] = [], kw?: Record<string, unknown>) => { calls.push([m, f, a, kw]); return handler(m, f, a, kw); } };
}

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
  it('makes a job once for the phone job id, so a resend never makes a second', async () => {
    setAddonForTests({ features: ALL });
    const c = rec((m, f) => {
      if (f === 'fs_crew_create_once') return { id: 55, created: true };
      if (f === 'read') return [{ name: 'FSM/55', id: 55 }];
      if (m === 'fsm.location' && f === 'search_read') return [{ id: 9 }];
      return [];
    });
    const ref = await createOdooJob(c as never, 1, job);
    expect(ref).toMatchObject({ id: 55, model: 'fsm.order' });
    const once = c.calls.find(([, f]) => f === 'fs_crew_create_once')!;
    expect(once[0]).toBe('fs_crew.request.once');
    expect(once[2].slice(0, 2)).toEqual(['job-abc', 'fsm.order']);
    expect(c.calls.some(([m, f]) => m === 'fsm.order' && f === 'create')).toBe(false);
  });

  it('writes the equipment warranty to the real fields and makes equipment once by its key', async () => {
    setAddonForTests({ features: ALL });
    const c = rec((_m, f) => (f === 'fs_crew_create_once' ? { id: 77, created: true } : []));
    const item = { key: 'inv1:0:0', name: 'Spring', lines: ['Sold'], warranty: { start: '2026-12-01', partsEnd: '2027-12-01', laborEnd: '2027-03-01', source: 'Invoice 7' } };
    await sendEquipment(c as never, 9, [item], { htmlNotes: false, product: false });
    const once = c.calls.find(([, f]) => f === 'fs_crew_create_once')!;
    expect(once[2].slice(0, 2)).toEqual(['inv1:0:0', 'fsm.equipment']);
    expect(once[2][2]).toMatchObject({ fs_crew_warranty_start: '2026-12-01', fs_crew_parts_end: '2027-12-01', fs_crew_labor_end: '2027-03-01', fs_crew_warranty_source: 'Invoice 7' });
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

describe('parts requests through Purchasing', () => {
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
});

describe('truck and request ids', () => {
  it('takes the worker\'s Default Vehicle (OCA Field Service Vehicles) first', async () => {
    const c = rec((m) => (m === 'fsm.person' ? [{ id: 3, vehicle_id: [4, 'Truck 4'] }] : []));
    expect(await vehicleVals(c as never, 3)).toEqual({ vehicle_id: 4 });
  });

  it('uses the one truck that lists them as driver when there is no Default Vehicle, and never guesses', async () => {
    const one = rec((m) => (m === 'fsm.person' ? [{ id: 3, vehicle_id: false }] : [8]));
    expect(await vehicleVals(one as never, 3)).toEqual({ vehicle_id: 8 });
    const two = rec((m) => (m === 'fsm.person' ? [{ id: 3, vehicle_id: false }] : [8, 9]));
    expect(await vehicleVals(two as never, 3)).toEqual({});
  });

  it('makes distinct request ids', () => {
    expect(newRequestId('x', 1, () => 0.1)).not.toBe(newRequestId('x', 1, () => 0.2));
  });
});
