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
