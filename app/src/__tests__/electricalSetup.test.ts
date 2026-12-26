import { ELECTRICAL_JOB_TYPES_PACK, ELECTRICAL_PARTS, ELECTRICAL_TEMPLATES } from '../lib/electricalPack';
import { electricalSetupPlan, planSize, runElectricalSetup } from '../lib/industrySetup';
import { parseIndustry } from '../lib/industry';
import { defaultJobTypes, ELECTRICAL_JOB_TYPES, GENERAL_JOB_TYPES } from '../lib/jobTypes';

type Row = Record<string, unknown> & { id: number };

/** A tiny in-memory Odoo with just the models the setup touches. */
function fakeOdoo(seed: { templates?: Row[]; products?: Row[]; quotes?: Row[] } = {}) {
  const db = { 'fsm.template': seed.templates ?? [], 'product.template': [] as Row[], 'product.product': seed.products ?? [], 'sale.order.template': seed.quotes ?? [] } as Record<string, Row[]>;
  const writes: string[] = [];
  let next = 100;
  const client = {
    session: { kind: 'oca' as const },
    call: async (model: string, method: string, args: unknown[], kwargs?: Record<string, unknown>) => {
      if (method === 'fields_get') return { name: {}, instructions: {}, duration: {}, type_id: {}, active: {}, list_price: {}, default_code: {}, type: {}, sale_ok: {}, lst_price: {}, product_tmpl_id: {} };
      if (method === 'search_read') {
        if (model === 'product.product') {
          const dom = JSON.stringify(args[0]);
          const q = /"default_code","ilike","([^"]*)"/.exec(dom)?.[1];
          const tmplId = (args[0] as unknown[][]).find((d) => Array.isArray(d) && d[0] === 'product_tmpl_id')?.[2];
          return db['product.product'].filter((r) => (q ? String(r.default_code).toLowerCase().includes(q.toLowerCase()) : true) && (tmplId ? r.product_tmpl_id === tmplId : true));
        }
        return db[model] ?? [];
      }
      if (method === 'create') {
        const vals = args[0] as Record<string, unknown>;
        const id = next++;
        writes.push(`${model}:${String(vals.name)}`);
        db[model].push({ id, ...vals });
        if (model === 'product.template') db['product.product'].push({ id: id + 1000, name: vals.name, default_code: vals.default_code, lst_price: vals.list_price, product_tmpl_id: id });
        return id;
      }
      void kwargs;
      return true;
    },
  };
  return { client: client as never as Parameters<typeof runElectricalSetup>[0], db, writes };
}

describe('Electrical industry', () => {
  it('is a known industry with its own starting job types', () => {
    expect(parseIndustry('electrical')).toBe('electrical');
    expect(defaultJobTypes('electrical')).toEqual(ELECTRICAL_JOB_TYPES);
    expect(defaultJobTypes('other')).toEqual(GENERAL_JOB_TYPES);
    expect(defaultJobTypes(true)).toContain('Broken spring');
    expect(defaultJobTypes('electrical')).not.toContain('Broken spring');
  });

  it('every template line names a part the pack has', () => {
    const codes = new Set(ELECTRICAL_PARTS.map((p) => p.code));
    for (const t of ELECTRICAL_TEMPLATES) for (const l of t.lines) expect(codes.has(l)).toBe(true);
    expect(new Set(ELECTRICAL_JOB_TYPES_PACK.map((j) => j.name)).size).toBe(ELECTRICAL_JOB_TYPES_PACK.length);
  });

  it('the job types on New job match the pack', () => {
    expect(ELECTRICAL_JOB_TYPES_PACK.map((j) => j.name).filter((n) => n !== 'Commercial service call' && n !== 'Lighting retrofit')).toEqual([...ELECTRICAL_JOB_TYPES]);
  });

  it('an empty Odoo is missing everything, and setup adds it all', async () => {
    const { client, db } = fakeOdoo();
    const plan = await electricalSetupPlan(client);
    expect(plan.jobTypes).toHaveLength(ELECTRICAL_JOB_TYPES_PACK.length);
    expect(plan.parts).toHaveLength(ELECTRICAL_PARTS.length);
    expect(plan.templates).toHaveLength(ELECTRICAL_TEMPLATES.length);
    await runElectricalSetup(client);
    expect(db['fsm.template']).toHaveLength(ELECTRICAL_JOB_TYPES_PACK.length);
    expect(db['product.template'].every((p) => p.type === 'service' && p.sale_ok === true)).toBe(true);
    expect(db['sale.order.template']).toHaveLength(ELECTRICAL_TEMPLATES.length);
    const good = db['sale.order.template'].find((t) => t.name === 'Panel upgrade: Good')!;
    expect((good.sale_order_template_line_ids as unknown[]).length).toBe(2);
  });

  it('running it again adds nothing', async () => {
    const { client, writes } = fakeOdoo();
    await runElectricalSetup(client);
    const before = writes.length;
    expect(planSize(await electricalSetupPlan(client))).toBe(0);
    await runElectricalSetup(client);
    expect(writes.length).toBe(before);
  });

  it("never changes what the owner already has (a renamed job type or a changed price stays)", async () => {
    const { client, db, writes } = fakeOdoo({
      templates: [{ id: 1, name: 'troubleshoot', instructions: 'My own words', duration: 2 }],
      products: [{ id: 2, name: 'My service call', default_code: 'ELEC-SVC', lst_price: 99, product_tmpl_id: 50 }],
      quotes: [{ id: 3, name: 'Ceiling fan install' }],
    });
    const plan = await electricalSetupPlan(client);
    expect(plan.jobTypes).not.toContain('Troubleshoot');
    expect(plan.parts).not.toContain('ELEC-SVC');
    expect(plan.templates).not.toContain('Ceiling fan install');
    await runElectricalSetup(client);
    expect(db['fsm.template'][0].instructions).toBe('My own words');
    expect(writes.some((w) => w.includes('My service call') || w === 'sale.order.template:Ceiling fan install')).toBe(false);
    expect(db['product.product'].find((p) => p.id === 2)?.lst_price).toBe(99);
  });
});
