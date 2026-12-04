import { setAddonForTests } from '../lib/addonStatus';
import { EMPTY_BUSINESS } from '../lib/invoices';
import { addonPlanValues, fetchPlans, mergePlans, savePlan, blankPlan, archivePlan, plansProblem } from '../lib/maintenancePlans';
import { fetchAddonRoles, listPeople, roleList, saveRoles } from '../lib/odooRoles';
import { clearPending, pendingBusiness, queueBusiness, saveStatus, setSaveStatus } from '../lib/settingsSync';
import { addonReminders, sameBusiness, mergeBusiness, mergeDiscounts, parseAddonBusiness, readSettings, toAddonValues, writeSettings } from '../lib/odooSettings';
import { planOf } from '../lib/planRecords';

type Call = [string, string, unknown[], Record<string, unknown>?];
const ALL = ['status', 'roles', 'role_text', 'business_settings', 'owner_settings', 'maintenance_plans', 'reminders'];
const REAL = { name: 'Johnsons Co', phone: '555', cashtag: '$real', venmo: '', zelle: '', reviewUrl: '', textOnMyWay: '', textEta: '', textConfirm: '', textReview: '', planHeading: '', paymentsHeading: '', customerTypes: [], useOdooLogo: false, industry: 'garage_doors', discountPresets: [10], remindersOn: true, followUpMonths: 6, warrantyNoticeDays: 30 };

beforeEach(() => setAddonForTests(null));

describe('business settings with the add-on', () => {
  it('real fields come first, the old file only fills what they leave empty', () => {
    const real = parseAddonBusiness({ ...REAL, venmo: '@real' })!;
    const old = { ...EMPTY_BUSINESS, name: 'Typed Name', cashtag: '$old', venmo: '@old', zelle: 'old@x.test', discounts: [{ label: 'Senior', pct: 10 }, { label: '$25 off', cents: 2500 }] };
    const m = mergeBusiness(real, old);
    expect(m).toMatchObject({ name: 'Typed Name', cashtag: '$real', venmo: '@real', zelle: 'old@x.test' });
    expect(m.discounts).toEqual(old.discounts);
  });

  it('shows the add-on discount percents when they differ from the old list', () => {
    expect(mergeDiscounts([5, 15], [{ label: 'Senior', pct: 10 }])).toEqual([{ label: '5%', pct: 5 }, { label: '15%', pct: 15 }]);
    expect(mergeDiscounts([], [{ label: 'Senior', pct: 10 }])).toEqual([{ label: 'Senior', pct: 10 }]);
  });

  it('reads through the add-on and remembers what it says about reminders', async () => {
    setAddonForTests({ features: ALL });
    const calls: Call[] = [];
    const c = { session: { uid: 7 }, call: async (m: string, f: string, a: unknown[]) => { calls.push([m, f, a]); if (f === 'fs_crew_business') return REAL; if (m === 'res.users') return [{ company_id: [3, 'x'] }]; return []; } };
    const got = await readSettings(c as never);
    expect(got?.business.cashtag).toBe('$real');
    expect(addonReminders()).toEqual({ on: true, followUpMonths: 6, warrantyNoticeDays: 30 });
    expect(calls.every(([, f]) => f !== 'write' && f !== 'create')).toBe(true);
  });

  it('reads the old file alone when the add-on is not there', async () => {
    const calls: Call[] = [];
    const c = { session: { uid: 7 }, call: async (m: string, f: string, a: unknown[]) => { calls.push([m, f, a]); if (m === 'res.users') return [{ company_id: [3, 'x'] }]; return []; } };
    expect(await readSettings(c as never)).toBeNull();
    expect(calls.some(([, f]) => f === 'fs_crew_business')).toBe(false);
  });

  it('falls back to the old file when the add-on call fails', async () => {
    setAddonForTests({ features: ALL });
    const c = { session: { uid: 7 }, call: async (m: string, f: string) => { if (f === 'fs_crew_business') throw new Error('boom'); if (m === 'res.users') return [{ company_id: [3, 'x'] }]; return []; } };
    expect(await readSettings(c as never)).toBeNull();
  });

  it('saves through the add-on only with the names it lists, and keeps the old file in step', async () => {
    setAddonForTests({ features: ALL });
    const calls: Call[] = [];
    const c = { session: { uid: 7 }, call: async (m: string, f: string, a: unknown[]) => { calls.push([m, f, a]); if (m === 'res.users') return [{ company_id: [3, 'x'] }]; if (f === 'create') return 90; return []; } };
    await writeSettings(c as never, { business: { ...EMPTY_BUSINESS, name: 'N', cashtag: '$a', discounts: [{ label: 'X', pct: 10 }, { label: '$25', cents: 2500 }] } });
    const save = calls.find(([, f]) => f === 'fs_crew_save_business')!;
    expect(Object.keys(save[2][0] as object)).not.toContain('name');
    expect(save[2][0]).toMatchObject({ cashtag: '$a', discountPresets: [10] });
    expect(calls.some(([m, f]) => m === 'ir.attachment' && f === 'create')).toBe(true);
  });

  it('writes the old file anyway when the add-on refuses, and says so', async () => {
    setAddonForTests({ features: ALL });
    const calls: Call[] = [];
    const c = { session: { uid: 7 }, call: async (m: string, f: string, a: unknown[]) => { calls.push([m, f, a]); if (f === 'fs_crew_save_business') throw new Error('Only an Owner can change the business settings.'); if (m === 'res.users') return [{ company_id: [3, 'x'] }]; return []; } };
    await expect(writeSettings(c as never, { business: EMPTY_BUSINESS })).rejects.toThrow(/Only an Owner/);
    expect(calls.some(([m, f]) => m === 'ir.attachment' && f === 'create')).toBe(true);
  });

  it('uses the add-on save call without the old file when the add-on is absent: old behaviour', async () => {
    const calls: Call[] = [];
    const c = { session: { uid: 7 }, call: async (m: string, f: string, a: unknown[]) => { calls.push([m, f, a]); if (m === 'res.users') return [{ company_id: [3, 'x'] }]; if (f === 'create') return 90; return []; } };
    await writeSettings(c as never, { business: EMPTY_BUSINESS });
    expect(calls.some(([, f]) => f === 'fs_crew_save_business')).toBe(false);
    expect(toAddonValues(EMPTY_BUSINESS)).toMatchObject({ useOdooLogo: false });
  });
});

describe('roles with the add-on', () => {
  const GROUPS: Record<string, number> = { 'base.group_system': 1, 'fs_crew.group_tech': 20, 'fs_crew.group_owner': 21, 'fs_crew.group_dispatch': 22, 'fs_crew.group_office': 23, 'fs_crew.group_sales': 24, 'fs_crew.group_warehouse': 25, 'fieldservice.group_fsm_manager': 2 };
  const ROLES = [['tech', 'fs_crew.group_tech'], ['owner', 'fs_crew.group_owner'], ['dispatch', 'fs_crew.group_dispatch'], ['office', 'fs_crew.group_office'], ['sales', 'fs_crew.group_sales'], ['warehouse', 'fs_crew.group_warehouse']].map(([key, group]) => ({ key, group, name: `${key} role`, gives: `${key} gives`, odooAccess: ['Field Service / User'] }));
  function fake(people: Record<number, number[]>) {
    const calls: Call[] = [];
    const client = {
      calls,
      session: { kind: 'oca', uid: 1 } as never,
      call: async (model: string, method: string, args: unknown[] = []) => {
        calls.push([model, method, args]);
        const k = `${model}.${method}`;
        if (k === 'res.groups.fs_crew_roles') return ROLES;
        if (k === 'res.users.has_group') return true;
        if (k === 'ir.model.data.search_read') return Object.entries(GROUPS).map(([x, id]) => ({ module: x.split('.')[0], name: x.split('.')[1], res_id: id }));
        if (k === 'res.users.fields_get') return { group_ids: {} };
        if (k === 'res.users.search_read') return Object.entries(people).map(([id, g]) => ({ id: Number(id), name: `User ${id}`, login: `u${id}`, group_ids: g }));
        if (k === 'res.users.read') return [{ id: (args[0] as number[])[0], group_ids: people[(args[0] as number[])[0]!] ?? [] }];
        if (k === 'res.users.write') {
          const id = (args[0] as number[])[0]!;
          for (const [op, g] of (args[1] as { group_ids: [number, number][] }).group_ids) people[id] = op === 4 ? [...(people[id] ?? []), g] : (people[id] ?? []).filter((x) => x !== g);
          return true;
        }
        throw new Error(`unexpected ${k}`);
      },
    };
    return client;
  }

  it('reads the add-on role list and shows its plain-words text', async () => {
    setAddonForTests({ features: ALL });
    const roles = (await fetchAddonRoles(fake({})))!;
    expect(roles).toHaveLength(6);
    expect(roleList(roles).find((r) => r.id === 'tech')!.detail).toMatch(/tech gives.*Field Service \/ User/);
    expect(roleList(undefined).find((r) => r.id === 'tech')!.detail).toMatch(/Field work/);
  });

  it('does not ask the add-on when it is absent or lacks roles', async () => {
    const c = fake({});
    expect(await fetchAddonRoles(c)).toBeUndefined();
    expect(c.calls).toHaveLength(0);
  });

  it('gives the add-on group, makes no group of its own and adds no big Odoo groups', async () => {
    setAddonForTests({ features: ALL });
    const c = fake({ 5: [] });
    const roles = (await fetchAddonRoles(c))!;
    const got = await saveRoles(c, 5, { tech: true, owner: false, dispatch: false, office: false, sales: false, warehouse: false }, roles);
    expect(got.tech).toBe(true);
    expect(c.calls.some(([m, f]) => m === 'res.groups' && f === 'create')).toBe(false);
    const write = c.calls.find(([m, f]) => m === 'res.users' && f === 'write')!;
    expect((write[2][1] as { group_ids: number[][] }).group_ids).toEqual([[4, 20]]);
  });

  it('shows a role held through an older Odoo group, and unticking it removes both', async () => {
    setAddonForTests({ features: ALL });
    const c = fake({ 6: [2] });
    const roles = (await fetchAddonRoles(c))!;
    expect((await listPeople(c, roles))[0]!.roles.owner).toBe(true);
    await saveRoles(c, 6, { tech: false, owner: false, dispatch: false, office: false, sales: false, warehouse: false }, roles);
    const write = c.calls.find(([m, f]) => m === 'res.users' && f === 'write')!;
    expect((write[2][1] as { group_ids: number[][] }).group_ids).toEqual([[3, 2]]);
  });
});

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

describe('saving to the add-on tidies what it would refuse', () => {
  it('adds https:// to a review link and strips spaces from handles, so one field cannot hold back the save', () => {
    const v = toAddonValues({ ...EMPTY_BUSINESS, reviewUrl: 'g.page/r/abc ', cashtag: '$ Johnsons', venmo: '@ john sons' });
    expect(v).toMatchObject({ reviewUrl: 'https://g.page/r/abc', cashtag: '$Johnsons', venmo: '@johnsons' });
    expect(toAddonValues({ ...EMPTY_BUSINESS, reviewUrl: 'http://x.test' }).reviewUrl).toBe('http://x.test');
    expect(toAddonValues(EMPTY_BUSINESS).reviewUrl).toBe('');
  });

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
