/**
 * The Import button under Management: sets up records Odoo is missing from
 * what the app already knows. Each item is counted first and only written when
 * the owner confirms; running it again skips what already exists. Never touches
 * customers, jobs or other phone data. Kept free of React; the client is passed in.
 */
import type { OdooClient } from './odoo';
import { addStarterPlans, fetchPlans, STARTER_PLANS, type MaintenancePlan } from './maintenancePlans';
import { planTemplate } from './odooRecurring';
import { planFrequencySet } from './planSetup';

type Client = Pick<OdooClient, 'call' | 'session'>;

export type ImportId = 'starterPlans' | 'planTemplates';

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
  return [starter, templates];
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
