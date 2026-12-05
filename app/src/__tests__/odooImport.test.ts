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

describe('Import: close rules and plan products', () => {
  it('fills the Completed stage only when it requires nothing', async () => {
    const empty = fakeFull();
    expect((await importPreview(empty.c as never)).find((i) => i.id === 'closeRules')!.missing).toBe(1);
    await runImport(empty.c as never, 'closeRules');
    expect(empty.writes).toHaveLength(1);
    const set = fakeFull({ stageFields: [11] });
    expect((await importPreview(set.c as never)).find((i) => i.id === 'closeRules')!.missing).toBe(0);
    await runImport(set.c as never, 'closeRules');
    expect(set.writes).toHaveLength(0);
  });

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
