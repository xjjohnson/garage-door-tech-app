/**
 * The Import button under Management: sets up records Odoo is missing from
 * what the app already knows. Each item is counted first and only written when
 * the owner confirms; running it again skips what already exists. Never touches
 * customers, jobs or other phone data. Kept free of React; the client is passed in.
 */
import type { OdooClient } from './odoo';
import { addStarterPlans, fetchPlans, STARTER_PLANS, type MaintenancePlan } from './maintenancePlans';
import { planTemplate } from './odooRecurring';
import { closeRules } from './odooCloseRules';
import { planProduct, saleRecurringOn } from './odooPlanSales';
import { planFrequencySet } from './planSetup';

type Client = Pick<OdooClient, 'call' | 'session'>;

export type ImportId = 'starterPlans' | 'planTemplates' | 'planProducts' | 'closeRules';

/** The order fields the phone fills, so Odoo can safely require them to complete a job. */
export const CLOSE_FIELDS = ['person_id', 'location_id', 'date_start', 'date_end'];

export interface ImportItem {
  id: ImportId;
  label: string;
  /** What it does, in plain words. */
  detail: string;
  /** How many records would be made now. */
  missing: number;
  /** Why it can't run here, when it can't. */
  problem?: string;
  /** Names of what would be made (for the confirm text). */
  names: string[];
}

const lower = (s: string) => s.trim().toLowerCase();

async function templateNames(c: Client): Promise<string[] | null> {
  try {
    const f = (await c.call('fsm.recurring.template', 'fields_get', [], { attributes: ['type'] })) as Record<string, unknown>;
    if (!f || !('name' in f)) return null;
    const rows = (await c.call('fsm.recurring.template', 'search_read', [[]], { fields: ['name'], limit: 500 })) as { name?: string }[];
    return rows.map((r) => String(r.name ?? ''));
  } catch {
    return null;
  }
}

async function plansOrEmpty(c: Client): Promise<MaintenancePlan[] | null> {
  try {
    return (await fetchPlans(c)).filter((p) => p.active);
  } catch {
    return null;
  }
}

/** What the Import button could set up in this Odoo right now, with counts. Reads only. */
export async function importPreview(c: Client): Promise<ImportItem[]> {
  const plans = await plansOrEmpty(c);
  const have = new Set((await fetchPlans(c, { includeArchived: true }).catch(() => [] as MaintenancePlan[])).map((p) => lower(p.name)));
  const starterMissing = STARTER_PLANS.filter((p) => !have.has(lower(p.name)));
  const starter: ImportItem = {
    id: 'starterPlans',
    label: 'Starter maintenance plans',
    detail: 'Yearly tune-up, Twice-a-year and Commercial plans, as agreement templates you can then edit.',
    missing: plans === null ? 0 : starterMissing.length,
    names: starterMissing.map((p) => p.name),
    ...(plans === null ? { problem: "Maintenance plans need the Agreement app in Odoo, and this Odoo doesn't have it." } : {}),
  };
  const existing = await templateNames(c);
  const need = existing && plans ? plans.filter((p) => !existing.map(lower).includes(lower(p.name))) : [];
  const templates: ImportItem = {
    id: 'planTemplates',
    label: 'Recurring templates for plans',
    detail: 'One Field Service recurring template per plan, named exactly like the plan, so Odoo can match a sold plan to its visits.',
    missing: need.length,
    names: need.map((p) => p.name),
    ...(existing === null ? { problem: "This Odoo has no Field Service Recurring Templates, so there is nothing to set up." } : plans === null ? { problem: 'No maintenance plans to read from.' } : {}),
  };
  const products = await productsItem(c, plans);
  const rules = await closeItem(c);
  return [starter, templates, products, rules];
}

async function plansNeedingProduct(c: Client, plans: MaintenancePlan[]): Promise<MaintenancePlan[]> {
  const out: MaintenancePlan[] = [];
  for (const p of plans) if (p.priceCents > 0 && !(await planProduct(c, p.name))) out.push(p);
  return out;
}

async function productsItem(c: Client, plans: MaintenancePlan[] | null): Promise<ImportItem> {
  const base = { id: 'planProducts' as const, label: 'Plans as Odoo products', detail: 'A service product at the plan price that creates a repeating order, linked to the plan\'s recurring template. Plans with no price are skipped.' };
  if (!(await saleRecurringOn(c))) return { ...base, missing: 0, names: [], problem: 'This Odoo does not have Field Service Sale Recurring, so plans work as before.' };
  const need = plans ? await plansNeedingProduct(c, plans) : [];
  return { ...base, missing: need.length, names: need.map((p) => p.name) };
}

async function closeItem(c: Client): Promise<ImportItem> {
  const base = { id: 'closeRules' as const, label: 'Required fields to close a job', detail: 'Makes Odoo require worker, location, actual start and actual end on the Completed stage. The phone fills all four.' };
  const rules = await closeRules(c);
  if (rules === null) return { ...base, missing: 0, names: [], problem: 'This Odoo does not have Field Service Stage Validation.' };
  if (rules.fields.length > 0) return { ...base, missing: 0, names: [] };
  return { ...base, missing: 1, names: ['Completed stage'] };
}

export interface ImportResult {
  made: number;
  skipped: number;
  failed: string[];
}

/** Runs one import item. Skips anything that already exists, so a second run makes nothing. */
export async function runImport(c: Client, id: ImportId): Promise<ImportResult> {
  if (id === 'starterPlans') {
    const made = await addStarterPlans(c);
    return { made, skipped: STARTER_PLANS.length - made, failed: [] };
  }
  if (id === 'closeRules') return importCloseRules(c);
  if (id === 'planProducts') return importProducts(c);
  const existing = await templateNames(c);
  if (existing === null) throw new Error('This Odoo has no Field Service Recurring Templates.');
  const have = new Set(existing.map(lower));
  const result: ImportResult = { made: 0, skipped: 0, failed: [] };
  for (const p of (await plansOrEmpty(c)) ?? []) {
    if (have.has(lower(p.name))) {
      result.skipped += 1;
      continue;
    }
    try {
      const set = await planFrequencySet(c, p);
      const made = await planTemplate(c, p, set);
      if (made) {
        result.made += 1;
        have.add(lower(p.name));
      } else result.failed.push(p.name);
    } catch {
      result.failed.push(p.name);
    }
  }
  return result;
}

/** Fills the Completed stage's Fields to Validate, only when it is empty so the owner's own choice is never changed. */
async function importCloseRules(c: Client): Promise<ImportResult> {
  const rules = await closeRules(c);
  if (rules === null) throw new Error('This Odoo has no Field Service Stage Validation.');
  if (rules.fields.length > 0) return { made: 0, skipped: 1, failed: [] };
  const stage = (await c.call('fsm.stage', 'search', [[['stage_type', '=', 'order'], ['is_closed', '=', true]]], { order: 'sequence asc, id asc', limit: 1 })) as number[];
  const fields = (await c.call('ir.model.fields', 'search', [[['model', '=', 'fsm.order'], ['name', 'in', CLOSE_FIELDS]]])) as number[];
  if (!stage[0] || fields.length === 0) throw new Error("Couldn't find the Completed stage or its fields.");
  await c.call('fsm.stage', 'write', [[stage[0]], { validate_field_ids: [[6, 0, fields]] }]);
  return { made: 1, skipped: 0, failed: [] };
}

/** One sellable service product per priced plan that has none, tied to the plan's recurring template. */
async function importProducts(c: Client): Promise<ImportResult> {
  if (!(await saleRecurringOn(c))) throw new Error('This Odoo does not have Field Service Sale Recurring.');
  const f = (await c.call('product.template', 'fields_get', [], { attributes: ['type'] })) as Record<string, unknown>;
  const result: ImportResult = { made: 0, skipped: 0, failed: [] };
  for (const p of ((await plansOrEmpty(c)) ?? []).filter((x) => x.priceCents > 0)) {
    if (await planProduct(c, p.name)) {
      result.skipped += 1;
      continue;
    }
    try {
      const set = await planFrequencySet(c, p);
      const template = await planTemplate(c, p, set);
      if (!template) throw new Error('no template');
      await c.call('product.template', 'create', [{ name: p.name, ...('type' in f ? { type: 'service' } : {}), list_price: p.priceCents / 100, sale_ok: true, field_service_tracking: 'recurring', fsm_recurring_template_id: template }]);
      result.made += 1;
    } catch {
      result.failed.push(p.name);
    }
  }
  return result;
}
