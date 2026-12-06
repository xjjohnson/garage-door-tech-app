import { importPreview, runImport } from '../lib/odooImport';

function fake(opts: { templates?: string[]; noModel?: boolean } = {}) {
  const templates = [...(opts.templates ?? [])];
  const calls: [string, string, unknown[]][] = [];
  const agreements = [
    { id: 1, name: 'Yearly tune-up', description: '<p>johnsons-plan:{"everyMonths":12,"termMonths":12,"visitsPerYear":1,"daysAhead":30}</p>', active: true },
    { id: 2, name: 'Twice-a-year', description: '<p>johnsons-plan:{"everyMonths":6,"termMonths":12,"visitsPerYear":2,"daysAhead":30}</p>', active: true },
  ];
  const c = {
    session: { kind: 'oca', uid: 1, fields: [] },
    call: async (model: string, method: string, args: unknown[]) => {
      calls.push([model, method, args]);
      if (model === 'fsm.recurring.template') {
        if (opts.noModel) throw new Error('no model');
        if (method === 'fields_get') return { name: {}, description: {}, fsm_frequency_set_id: {} };
        if (method === 'search_read') return templates.map((name, i) => ({ id: i + 1, name }));
        if (method === 'search') {
          const n = ((args[0] as unknown[][])[0] as string[])[2];
          return templates.includes(n) ? [1] : [];
        }
        if (method === 'create') {
          templates.push((args[0] as { name: string }).name);
          return 50 + templates.length;
        }
      }
      if (model === 'agreement' && method === 'fields_get') return { name: {}, description: {}, active: {}, is_template: {}, code: {} };
      if (model === 'agreement' && method === 'search_read') return agreements;
      if (model === 'fsm.frequency.set') {
        if (method === 'search') return [9];
      }
      return true;
    },
  };
  return { c, calls, templates };
}

describe('Import', () => {
  it('counts the plans that have no recurring template yet', async () => {
    const { c } = fake({ templates: ['Yearly tune-up'] });
    const items = await importPreview(c as never);
    const t = items.find((i) => i.id === 'planTemplates')!;
    expect(t.missing).toBe(1);
    expect(t.names).toEqual(['Twice-a-year']);
  });

  it('makes only the missing templates, named exactly like the plan, and a second run makes none', async () => {
    const { c, calls, templates } = fake();
    const r1 = await runImport(c as never, 'planTemplates');
    expect(r1.made).toBe(2);
    expect([...templates].sort()).toEqual(['Twice-a-year', 'Yearly tune-up']);
    const r2 = await runImport(c as never, 'planTemplates');
    expect(r2.made).toBe(0);
    expect(r2.skipped).toBe(2);
    expect(calls.filter(([m, me]) => m === 'fsm.recurring.template' && me === 'create')).toHaveLength(2);
  });

  it('says why when this Odoo has no recurring templates', async () => {
    const { c } = fake({ noModel: true });
    const t = (await importPreview(c as never)).find((i) => i.id === 'planTemplates')!;
    expect(t.problem).toBeTruthy();
    await expect(runImport(c as never, 'planTemplates')).rejects.toThrow();
  });
});

function fakeFull(opts: { stageFields?: number[]; priced?: boolean } = {}) {
  const writes: [string, string, unknown[]][] = [];
  const products: string[] = [];
  const base = fake();
  const c = {
    session: { kind: 'oca', uid: 1, fields: [] },
    call: async (model: string, method: string, args: unknown[], kw?: Record<string, unknown>) => {
      if (model === 'agreement' && method === 'search_read') {
        const price = opts.priced === false ? 0 : 150;
        return [{ id: 1, name: 'Yearly tune-up', description: `<p>johnsons-plan:{"everyMonths":12,"termMonths":12,"visitsPerYear":1,"daysAhead":30,"priceCents":${price * 100}}</p>`, active: true }];
      }
      if (model === 'product.template' && method === 'fields_get') {
        return { type: {}, field_service_tracking: { selection: [['recurring', 'R']] }, fsm_recurring_template_id: {} };
      }
      if (model === 'sale.order.line' && method === 'fields_get') return { fsm_recurring_id: {} };
      if (model === 'fsm.recurring' && method === 'fields_get') return { sale_line_id: {}, location_id: {} };
      if (model === 'sale.order' && method === 'fields_get') return { fsm_location_id: {} };
      if (model === 'product.product' && method === 'search_read') return products.length ? [{ id: 5 }] : [];
      if (model === 'product.template' && method === 'create') {
        products.push((args[0] as { name: string }).name);
        return 70;
      }
      if (model === 'fsm.stage' && method === 'fields_get') return { validate_field_ids: {} };
      if (model === 'fsm.stage' && method === 'search_read') return [{ id: 3, name: 'Completed', validate_field_ids: opts.stageFields ?? [] }];
      if (model === 'fsm.stage' && method === 'search') return [3];
      if (model === 'ir.model.fields' && method === 'search') return [11, 12, 13, 14];
      if (model === 'ir.model.fields' && method === 'read') return [{ name: 'date_end', field_description: 'Actual End' }];
      if (model === 'fsm.stage' && method === 'write') {
        writes.push([model, method, args]);
        return true;
      }
      void kw;
      return base.c.call(model, method, args);
    },
  };
  return { c, writes, products };
}

describe('Import: plan products', () => {
  it('makes a product for a priced plan that has none, once', async () => {
    const f = fakeFull();
    const item = (await importPreview(f.c as never)).find((i) => i.id === 'planProducts')!;
    expect(item.names).toEqual(['Yearly tune-up']);
    const r = await runImport(f.c as never, 'planProducts');
    expect(r.made).toBe(1);
    expect(f.products).toEqual(['Yearly tune-up']);
    expect((await runImport(f.c as never, 'planProducts')).skipped).toBe(1);
  });

  it('skips plans with no price', async () => {
    const f = fakeFull({ priced: false });
    expect((await importPreview(f.c as never)).find((i) => i.id === 'planProducts')!.missing).toBe(0);
  });
});

function fakeTrucks(opts: { vehicles?: { id: number; name: string; person_id: unknown }[] } = {}) {
  const vehicles = [...(opts.vehicles ?? [])];
  const locations: string[] = [];
  const c = {
    session: { kind: 'oca', uid: 1, fields: [] },
    call: async (model: string, method: string, args: unknown[]) => {
      if (model === 'fsm.person' && method === 'fields_get') return { name: {}, phone: {}, email: {} };
      if (model === 'fsm.person' && method === 'search_read') return [{ id: 1, name: 'Sam Lee' }, { id: 2, name: 'Pat Moe' }];
      if (model === 'fsm.vehicle' && method === 'fields_get') return { name: {}, person_id: {}, inventory_location_id: {} };
      if (model === 'fsm.vehicle' && method === 'search_read') return vehicles;
      if (model === 'fsm.vehicle' && method === 'create') {
        const v = args[0] as { name: string; person_id: number };
        vehicles.push({ id: 90 + vehicles.length, name: v.name, person_id: v.person_id });
        return 90;
      }
      if (model === 'stock.location' && method === 'search_read') {
        const d = JSON.stringify(args[0]);
        if (d.includes('"Stock"')) return [{ id: 1, complete_name: 'WH/Stock' }];
        return [];
      }
      if (model === 'stock.location' && method === 'create') {
        locations.push((args[0] as { name: string }).name);
        return 40 + locations.length;
      }
      return true;
    },
  };
  return { c, vehicles, locations };
}

describe('Import: a truck for each tech', () => {
  it('counts only techs with no truck, by driver or by name', async () => {
    const f = fakeTrucks({ vehicles: [{ id: 5, name: 'Truck 1', person_id: [1, 'Sam Lee'] }] });
    const item = (await importPreview(f.c as never)).find((i) => i.id === 'techTrucks')!;
    expect(item.names).toEqual(['Truck - Pat Moe']);
  });

  it('makes the vehicle and its stock location, and a second run makes nothing', async () => {
    const f = fakeTrucks();
    const r = await runImport(f.c as never, 'techTrucks');
    expect(r.made).toBe(2);
    expect(f.locations).toEqual(['Truck - Sam Lee', 'Truck - Pat Moe']);
    expect(f.vehicles.map((v) => v.name)).toEqual(['Truck - Sam Lee', 'Truck - Pat Moe']);
    const again = await runImport(f.c as never, 'techTrucks');
    expect(again.made).toBe(0);
  });
});
