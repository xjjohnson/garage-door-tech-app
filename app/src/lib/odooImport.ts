/**
 * The Import button under Management: sets up records Odoo is missing from
 * what the app already knows. Each item is counted first and only written when
 * the owner confirms; running it again skips what already exists. Never touches
 * customers, jobs or other phone data. Kept free of React; the client is passed in.
 */
import type { OdooClient } from './odoo';
import { addStarterPlans, fetchPlans, STARTER_PLANS, type MaintenancePlan } from './maintenancePlans';
import { planTemplate } from './odooRecurring';
import { planProduct, saleRecurringOn } from './odooPlanSales';
import { planFrequencySet } from './planSetup';
import { ensureTruckLocation, listTechs, listTruckEdits, saveTruck, truckSource, vehicleLinksLocation, type TruckEdit } from './odooManage';

type Client = Pick<OdooClient, 'call' | 'session'>;

export type ImportId = 'starterPlans' | 'planTemplates' | 'planProducts' | 'techTrucks';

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
  const trucks = await trucksItem(c);
  return [starter, templates, products, trucks];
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


const words = (s: string) => lower(s).replace(/[^a-z0-9]+/g, ' ').trim();
/** A truck belongs to a tech when it lists them as driver, or its name has their full name or first name in it. */
function ownsTruck(t: TruckEdit & { id: number }, tech: { id: number; name: string }): boolean {
  if (t.personId === tech.id) return true;
  const n = ` ${words(t.name).replace(/ s /g, ' ')} `;
  const full = words(tech.name);
  const first = full.split(' ')[0] ?? '';
  return n.includes(` ${full} `) || (first.length >= 3 && n.includes(` ${first} `));
}

async function techsWithoutTruck(c: Client): Promise<{ source: Awaited<ReturnType<typeof truckSource>>; need: { id: number; name: string }[] } | null> {
  const source = await truckSource(c as OdooClient);
  if (source === 'none') return null;
  const techs = await listTechs(c as OdooClient);
  const trucks = await listTruckEdits(c as OdooClient, source);
  return { source, need: techs.filter((t) => !trucks.some((k) => ownsTruck(k, t))) };
}

async function trucksItem(c: Client): Promise<ImportItem> {
  const base = { id: 'techTrucks' as const, label: 'A truck for each tech', detail: 'For each Field Service tech with no truck, makes "Truck - <name>" (a vehicle when Odoo has them) and its Inventory stock location, so Truck stock finds it. Techs who already have one are skipped.' };
  try {
    const r = await techsWithoutTruck(c);
    if (!r) return { ...base, missing: 0, names: [], problem: "This Odoo has no Field Service Vehicles or Inventory, so there's nowhere to keep trucks." };
    return { ...base, missing: r.need.length, names: r.need.map((t) => `Truck - ${t.name}`) };
  } catch {
    return { ...base, missing: 0, names: [], problem: "Couldn't read trucks or techs from this Odoo." };
  }
}

async function importTrucks(c: Client): Promise<ImportResult> {
  const r = await techsWithoutTruck(c);
  if (!r) throw new Error("This Odoo has no Field Service Vehicles or Inventory, so there's nowhere to keep trucks.");
  const techs = await listTechs(c as OdooClient);
  const result: ImportResult = { made: 0, skipped: techs.length - r.need.length, failed: [] };
  const links = r.source === 'vehicle' && (await vehicleLinksLocation(c as OdooClient));
  for (const t of r.need) {
    const name = `Truck - ${t.name}`;
    try {
      const loc = await ensureTruckLocation(c as OdooClient, name);
      if (r.source === 'vehicle') await saveTruck(c as OdooClient, 'vehicle', { name, personId: t.id, ...(links ? { locationId: loc.id } : {}) });
      result.made += 1;
    } catch {
      result.failed.push(name);
    }
  }
  return result;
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
  if (id === 'planProducts') return importProducts(c);
  if (id === 'techTrucks') return importTrucks(c);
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
