import { setAddonForTests } from '../lib/addonStatus';
import { EMPTY_BUSINESS } from '../lib/invoices';
import { addonPlanValues, fetchPlans, mergePlans, savePlan, blankPlan, archivePlan, plansProblem } from '../lib/maintenancePlans';
import { clearPending, pendingBusiness, queueBusiness, saveStatus, setSaveStatus } from '../lib/settingsSync';
import { sameBusiness } from '../lib/odooSettings';
import { planOf } from '../lib/planRecords';

type Call = [string, string, unknown[], Record<string, unknown>?];
const ALL = ['status', 'maintenance_plans'];
const REAL = { name: 'Johnsons Co', phone: '555', cashtag: '$real', venmo: '', zelle: '', reviewUrl: '', textOnMyWay: '', textEta: '', textConfirm: '', textReview: '', planHeading: '', paymentsHeading: '', customerTypes: [], useOdooLogo: false, industry: 'garage_doors', discountPresets: [10], remindersOn: true, followUpMonths: 6, warrantyNoticeDays: 30 };

beforeEach(() => setAddonForTests(null));

describe('maintenance plans with the add-on', () => {
  const PLAN = { id: 4, name: 'Yearly tune-up', description: 'd', everyMonths: 12, visitsPerYear: 1, daysAhead: 30, termMonths: 12, renews: true, noticeDays: 30, priceCents: 14900, perks: ['Priority'], audience: 'all', types: [], sort: 10, active: true };
  const old = { ...blankPlan(), id: 4, name: 'yearly tune-up' };
  const olderOnly = { ...blankPlan(), id: 9, name: 'Commercial' };

  it('merges by name so a plan never shows twice and an older one stays', () => {
    const a = { ...blankPlan(), id: 4, name: 'Yearly tune-up', source: 'addon' as const };
    const m = mergePlans([a], [old, olderOnly]);
    expect(m.map((p) => p.name)).toEqual(['Commercial', 'Yearly tune-up']);
    expect(m.find((p) => p.name === 'Yearly tune-up')!.source).toBe('addon');
  });

  it('reads real records, merged with the older ones', async () => {
    setAddonForTests({ features: ALL });
    const c = { session: {}, call: async (m: string, f: string) => { if (f === 'fs_crew_plans') return [PLAN]; if (f === 'fields_get') throw new Error('no agreement'); return []; } };
    const list = await fetchPlans(c as never);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Yearly tune-up', priceCents: 14900, source: 'addon', perks: ['Priority'] });
  });

  it('falls back to the older plans when the add-on call fails', async () => {
    setAddonForTests({ features: ALL });
    const c = { session: {}, call: async (_m: string, f: string) => { if (f === 'fs_crew_plans') throw new Error('x'); if (f === 'fields_get') throw new Error('no agreement'); return []; } };
    expect(await fetchPlans(c as never)).toEqual([]);
  });

  it('saves a new plan as a real record, and edits a real one in place', async () => {
    setAddonForTests({ features: ALL });
    const calls: Call[] = [];
    const c = { session: {}, call: async (m: string, f: string, a: unknown[]) => { calls.push([m, f, a]); return f === 'create' ? 12 : f === 'search' ? [] : true; } };
    expect(await savePlan(c as never, { ...blankPlan(), name: 'New', priceCents: 5000, perks: ['a', 'b'] })).toBe(12);
    expect(calls.find(([, f]) => f === 'create')![2][0]).toMatchObject({ name: 'New', price: 50, perks: 'a\nb' });
    expect(await savePlan(c as never, { ...blankPlan(), id: 12, source: 'addon', name: 'New' })).toBe(12);
    expect(calls.some(([m, f]) => m === 'fs_crew.maintenance.plan' && f === 'write')).toBe(true);
    await archivePlan(c as never, 12, 'addon');
    expect(calls.at(-1)).toEqual(['fs_crew.maintenance.plan', 'write', [[12], { active: false }]]);
  });

  it('keeps a plan with a Visit type as an agreement (the add-on has no place for it yet)', async () => {
    setAddonForTests({ features: ALL });
    const calls: Call[] = [];
    const c = { session: {}, call: async (m: string, f: string, a: unknown[]) => { calls.push([m, f, a]); if (f === 'fields_get') return { name: {}, description: { type: 'html' } }; return f === 'create' ? 31 : []; } };
    await savePlan(c as never, { ...blankPlan(), name: 'Typed', jobTypeId: 5 });
    expect(calls.some(([m]) => m === 'fs_crew.maintenance.plan')).toBe(false);
    expect(calls.some(([m, f]) => m === 'agreement' && f === 'create')).toBe(true);
  });

  it('needs no Agreement app with the add-on, and says so without it', async () => {
    setAddonForTests({ features: ALL });
    expect(await plansProblem({ call: async () => { throw new Error('no'); } } as never)).toBeNull();
    setAddonForTests(null);
    expect(await plansProblem({ call: async () => { throw new Error('no'); } } as never)).toMatch(/Agreement/);
  });

  it('maps the add-on fields for a record, including customer types', async () => {
    const c = { call: async () => [3, 4] };
    expect(await addonPlanValues(c as never, { ...blankPlan(), name: ' X ', types: ['Homeowner'] })).toMatchObject({ name: 'X', customer_type_ids: [[6, 0, [3, 4]]] });
  });

  it('finds the plan an old agreement was made from by name when ids come from two places', () => {
    const plans = [{ id: 3, name: 'Yearly tune-up' }, { id: 7, name: 'Other' }];
    expect(planOf({ name: 'Yearly tune-up', notes: 'Plan #7.' }, plans)).toBe(3);
    expect(planOf({ name: 'Renamed', notes: 'Plan #7.' }, plans)).toBe(7);
  });
});

describe('saving business details', () => {
  it('notices a changed appointment confirmation text', () => {
    expect(sameBusiness({ ...EMPTY_BUSINESS, textConfirm: 'a' }, { ...EMPTY_BUSINESS, textConfirm: 'b' })).toBe(false);
  });

  it('reports saving, and the reason for a refusal', () => {
    queueBusiness(EMPTY_BUSINESS);
    expect(saveStatus().state).toBe('saving');
    setSaveStatus({ state: 'error', message: 'The review link must start with http://' });
    expect(saveStatus()).toMatchObject({ state: 'error' });
    clearPending(pendingBusiness()!);
  });
});
