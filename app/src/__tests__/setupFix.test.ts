import { planFix, isOdooAdmin } from '../lib/setupFix';

type Row = Record<string, unknown>;

/** A pretend Odoo: `state` holds what is set; every call is recorded. */
function fake(state: { groups?: Record<string, boolean>; persons?: number; templates?: number; trucks?: number; stageFields?: number[]; hiddenType?: boolean } = {}) {
  const calls: { model: string; method: string; args: unknown[] }[] = [];
  const st = { groups: { 'base.group_system': true, ...state.groups } as Record<string, boolean>, persons: state.persons ?? 0, templates: state.templates ?? 0, trucks: state.trucks ?? 0 };
  return {
    calls,
    session: { kind: 'oca' as const, me: 0, apps: {}, name: 'J', uid: 7 } as never,
    async call(model: string, method: string, args: unknown[], kw: Row = {}) {
      calls.push({ model, method, args });
      if (model === 'res.users' && method === 'has_group') return st.groups[args[1] as string] ?? false;
      if (model === 'res.users' && method === 'read') return [{ partner_id: [70, 'J'] }];
      if (model === 'fsm.person' && method === 'search_count') return st.persons;
      if (model === 'res.partner' && method === 'write') { st.persons = 1; return true; }
      if (model === 'res.config.settings' && method === 'fields_get') return { group_discount_per_so_line: {}, group_product_pricelist: {} };
      if (model === 'res.config.settings' && method === 'create') return 5;
      if (model === 'res.config.settings' && method === 'execute') { st.groups['sale.group_discount_per_so_line'] = true; st.groups['product.group_product_pricelist'] = true; return true; }
      if (model === 'sale.order.template' && method === 'search_count') return (kw.context as Row | undefined)?.active_test === false ? 0 : st.templates;
      if (model === 'sale.order.template' && method === 'create') { st.templates++; return st.templates; }
      if (model === 'stock.location' && method === 'search_count') return st.trucks;
      if (model === 'stock.location' && method === 'search_read') return (args[0] as unknown[][]).some((d) => d[0] === 'name' && d[2] === 'Stock') ? [{ id: 3, complete_name: 'WH/Stock' }] : [];
      if (model === 'stock.location' && method === 'create') { st.trucks++; return 9; }
      if (model === 'stock.picking.type' && method === 'search_count') return state.hiddenType === undefined ? 1 : 0;
      if (model === 'stock.picking.type' && method === 'search') return state.hiddenType ? [11] : [];
      if (model === 'fsm.stage' && method === 'fields_get') return { validate_field_ids: {} };
      if (model === 'fsm.stage' && method === 'search_read') return [{ id: 4, name: 'Completed', validate_field_ids: state.stageFields ?? [] }];
      if (model === 'ir.model.fields') return [{ id: 1, name: 'person_id' }, { id: 2, name: 'date_end' }];
      return true;
    },
  };
}
const writes = (c: ReturnType<typeof fake>) => c.calls.filter((x) => ['write', 'create', 'execute'].includes(x.method));

describe('setup fixes', () => {
  it('only says admin for an Odoo administrator', async () => {
    expect(await isOdooAdmin(fake())).toBe(true);
    expect(await isOdooAdmin(fake({ groups: { 'base.group_system': false } }))).toBe(false);
  });

  it('writes nothing until apply, and ticks Is a FS Worker on your own contact', async () => {
    const c = fake();
    const plan = await planFix(c, 'worker');
    expect(plan.writes[0]).toMatch(/FS Worker/);
    expect(writes(c)).toHaveLength(0);
    await plan.apply();
    expect(c.calls.find((x) => x.method === 'write')).toMatchObject({ model: 'res.partner', args: [[70], { fsm_person: true }] });
  });

  it('skips a worker that already exists', async () => {
    const plan = await planFix(fake({ persons: 1 }), 'worker');
    expect(plan.skip).toBeTruthy();
  });

  it('turns on Discounts through Odoo settings and checks the group came on', async () => {
    const c = fake();
    const plan = await planFix(c, 'discounts');
    await plan.apply();
    expect(c.calls.find((x) => x.method === 'create')?.args).toEqual([{ group_discount_per_so_line: true }]);
    expect(c.calls.some((x) => x.method === 'execute')).toBe(true);
    expect((await planFix(c, 'discounts')).skip).toMatch(/already on/);
  });

  it('turns on Pricelists, and reports it when Odoo did not take it', async () => {
    const c = fake();
    c.call = (async (model: string, method: string, args: unknown[]) => (model === 'res.users' ? false : model === 'res.config.settings' && method === 'fields_get' ? { group_product_pricelist: {} } : 1)) as never;
    const plan = await planFix(c, 'pricelists');
    await expect(plan.apply()).rejects.toThrow(/did not turn Pricelists on/);
  });

  it('makes the three starter templates once', async () => {
    const c = fake();
    const plan = await planFix(c, 'templates');
    expect(plan.writes).toHaveLength(3);
    await plan.apply();
    expect(c.calls.filter((x) => x.model === 'sale.order.template' && x.method === 'create')).toHaveLength(3);
    expect((await planFix(c, 'templates')).skip).toBeTruthy();
  });

  it('makes a truck named after your profile under Stock, and skips when a truck exists', async () => {
    const c = fake();
    await (await planFix(c, 'truck')).apply();
    expect(c.calls.find((x) => x.model === 'stock.location' && x.method === 'create')?.args).toEqual([{ name: 'Truck - J', usage: 'internal', location_id: 3 }]);
    expect((await planFix(fake({ trucks: 1 }), 'truck')).skip).toBeTruthy();
  });

  it('sets the close fields only when the stage requires nothing, adding and never removing', async () => {
    const c = fake();
    await (await planFix(c, 'closerules')).apply();
    expect(c.calls.find((x) => x.model === 'fsm.stage' && x.method === 'write')?.args).toEqual([[4], { validate_field_ids: [[4, 1], [4, 2]] }]);
    expect((await planFix(fake({ stageFields: [1] }), 'closerules')).skip).toMatch(/already requires/);
  });

  it('shows a hidden internal transfer type, and skips when one is already shown or none exists', async () => {
    const c = fake({ hiddenType: true });
    await (await planFix(c, 'internal')).apply();
    expect(c.calls.find((x) => x.model === 'stock.picking.type' && x.method === 'write')?.args).toEqual([[11], { active: true }]);
    expect((await planFix(fake(), 'internal')).skip).toMatch(/already has/);
    expect((await planFix(fake({ hiddenType: false }), 'internal')).skip).toMatch(/no internal transfer type/);
  });

  it.each([['fsmequipment', 'group_fsm_equipment', 'Manage Equipments'], ['fsmtags', 'group_fsm_tag', 'Manage Tags']] as const)('turns on %s only after apply, and skips when already on or missing', async (id, field, label) => {
    let on = false;
    const calls: { model: string; method: string; args: unknown[] }[] = [];
    const c = {
      calls,
      session: { kind: 'oca' as const, me: 0, apps: {}, name: 'J', uid: 7 } as never,
      async call(model: string, method: string, args: unknown[]) {
        calls.push({ model, method, args });
        if (method === 'fields_get') return { [field]: {} };
        if (method === 'default_get') return { [field]: on };
        if (method === 'execute') { on = true; return true; }
        return 5;
      },
    };
    const plan = await planFix(c, id);
    expect(plan.writes[0]).toMatch(label);
    expect(calls.some((x) => x.method === 'create' || x.method === 'execute')).toBe(false);
    await plan.apply();
    expect(calls.find((x) => x.method === 'create')?.args).toEqual([{ [field]: true }]);
    expect((await planFix(c, id)).skip).toMatch(/already on/);
    c.call = (async (_m: string, method: string) => (method === 'fields_get' ? {} : {})) as never;
    expect((await planFix(c, id)).skip).toMatch(/no .* switch/);
  });
});
