/**
 * Fix buttons for the Setup check. Each fix is one small, ordinary Odoo
 * write (the same thing you would do by hand in Odoo), offered only to an Odoo
 * administrator. `planFix` reads Odoo first and says exactly what it will
 * write, or that there is nothing to do; nothing is written until `apply` is
 * called, one fix per tap. Modules are never installed here, old phone data is
 * never sent, and anything already set is skipped. Kept free of React.
 */
import { ensureTruckLocation } from './odooManage';
import type { CheckClient } from './setupCheck';

export type FixId = 'worker' | 'discounts' | 'pricelists' | 'templates' | 'truck' | 'internal' | 'closerules' | 'fsmequipment' | 'fsmtags';

export interface FixPlan {
  /** Plain lines saying exactly what will be written in Odoo. Empty when `skip` is set. */
  writes: string[];
  /** Set when there is nothing to write (already done, or this Odoo can't take it); says why. */
  skip?: string;
  /** Does the writes and returns a plain "done" line. Throws with Odoo's own words when Odoo refuses. */
  apply(): Promise<string>;
}

const nothing = (skip: string): FixPlan => ({ writes: [], skip, apply: async () => skip });

const TEMPLATE_NAMES = ['Opener · Good', 'Opener · Better', 'Opener · Best'];
export const STARTER_TRUCK = 'Truck 1';
/** The job fields the phone fills in by itself, so asking Odoo to require them can't block a Close job. */
export const CLOSE_FIELDS: { name: string; label: string }[] = [
  { name: 'person_id', label: 'Worker' },
  { name: 'location_id', label: 'Location' },
  { name: 'date_start', label: 'Actual Start' },
  { name: 'date_end', label: 'Actual End' },
];

/** The Odoo settings switches the app can press, by the field name on Odoo's settings form and the group it turns on. */
const SETTINGS: Record<'discounts' | 'pricelists', { field: string; group: string; label: string }> = {
  discounts: { field: 'group_discount_per_so_line', group: 'sale.group_discount_per_so_line', label: 'Discounts' },
  pricelists: { field: 'group_product_pricelist', group: 'product.group_product_pricelist', label: 'Pricelists' },
};

/**
 * Field Service's own "Manage ..." switches (Settings > Field Service). Each is an access group that hides a
 * menu and its fields until it is on. The app reads and writes equipment and tags, so these two are fixable.
 * Only switches that add an access group are pressed here; the ones that install a module (Manage Agreements,
 * Recurring, Routes and so on) are never touched by the app.
 */
export const FSM_SWITCHES: Record<'fsmequipment' | 'fsmtags', { field: string; label: string; menu: string }> = {
  fsmequipment: { field: 'group_fsm_equipment', label: 'Manage Equipments', menu: 'Field Service > Configuration > Settings' },
  fsmtags: { field: 'group_fsm_tag', label: 'Manage Tags', menu: 'Field Service > Configuration > Settings' },
};

/** Current value of a res.config.settings switch (true/false), or null when this user or Odoo can't say. */
export async function readSwitch(c: CheckClient, field: string): Promise<boolean | null> {
  try {
    const f = (await c.call('res.config.settings', 'fields_get', [], { attributes: ['type'] })) as Record<string, unknown> | null;
    if (!f || !(field in f)) return null;
    const d = (await c.call('res.config.settings', 'default_get', [[field]])) as Record<string, unknown> | null;
    return typeof d?.[field] === 'boolean' ? (d[field] as boolean) : null;
  } catch {
    return null;
  }
}

async function fsmSwitchPlan(c: CheckClient, which: 'fsmequipment' | 'fsmtags'): Promise<FixPlan> {
  const s = FSM_SWITCHES[which];
  const now = await readSwitch(c, s.field);
  if (now === null) return nothing(`This Odoo has no ${s.label} switch the app can press. Turn it on in ${s.menu} by hand.`);
  if (now) return nothing(`${s.label} is already on.`);
  return {
    writes: [`Odoo Settings: turn on ${s.label} (${s.menu}), then Odoo's own Save. Nothing is installed.`],
    apply: async () => {
      const id = (await c.call('res.config.settings', 'create', [{ [s.field]: true }])) as number;
      await c.call('res.config.settings', 'execute', [[id]]);
      if ((await readSwitch(c, s.field)) !== true) throw new Error(`Odoo did not turn ${s.label} on. Turn it on in ${s.menu} by hand.`);
      return `${s.label} is on.`;
    },
  };
}

/** True when the signed-in user is an Odoo administrator. */
export async function isOdooAdmin(c: CheckClient): Promise<boolean> {
  if (!c.session.uid) return false;
  try {
    return (await c.call('res.users', 'has_group', [[c.session.uid], 'base.group_system'])) === true;
  } catch {
    return false;
  }
}

const num = (v: unknown): number => (Array.isArray(v) && typeof v[0] === 'number' ? v[0] : typeof v === 'number' ? v : 0);

async function workerPlan(c: CheckClient): Promise<FixPlan> {
  const [me] = (await c.call('res.users', 'read', [[c.session.uid]], { fields: ['partner_id'] })) as { partner_id?: unknown }[];
  const partner = num(me?.partner_id);
  if (!partner) return nothing("Couldn't find your contact in Odoo.");
  const have = (await c.call('fsm.person', 'search_count', [[['partner_id', '=', partner]]])) as number;
  if (have > 0) return nothing('You already have a worker record. Sign in again on the phone.');
  return {
    writes: ['On your own contact in Odoo, tick "Is a FS Worker".'],
    apply: async () => {
      await c.call('res.partner', 'write', [[partner], { fsm_person: true }]);
      // Odoo makes the worker from the tick; if this version does not, make it from the contact.
      const now = (await c.call('fsm.person', 'search_count', [[['partner_id', '=', partner]]])) as number;
      if (now === 0) await c.call('fsm.person', 'create', [{ partner_id: partner }]);
      return 'Done. Sign out and in again on the phone so jobs can be given to you.';
    },
  };
}

async function settingPlan(c: CheckClient, which: 'discounts' | 'pricelists'): Promise<FixPlan> {
  const s = SETTINGS[which];
  if (c.session.uid && (await c.call('res.users', 'has_group', [[c.session.uid], s.group]).catch(() => null)) === true) return nothing(`${s.label} is already on.`);
  const fields = (await c.call('res.config.settings', 'fields_get', [], { attributes: ['type'] }).catch(() => null)) as Record<string, unknown> | null;
  if (!fields || !(s.field in fields)) return nothing(`This Odoo has no ${s.label} switch the app can press. Turn it on in Odoo Settings by hand.`);
  return {
    writes: [`Odoo Settings: turn on ${s.label} (the same switch as Sales > Configuration > Settings > Pricing), then Odoo's own Save.`],
    apply: async () => {
      const id = (await c.call('res.config.settings', 'create', [{ [s.field]: true }])) as number;
      await c.call('res.config.settings', 'execute', [[id]]);
      const on = await c.call('res.users', 'has_group', [[c.session.uid], s.group]).catch(() => null);
      if (on !== true) throw new Error(`Odoo did not turn ${s.label} on. Turn it on in Odoo Settings by hand.`);
      return `${s.label} is on.`;
    },
  };
}

async function templatesPlan(c: CheckClient): Promise<FixPlan> {
  const active = (await c.call('sale.order.template', 'search_count', [[['active', '=', true]]])) as number;
  if (active > 0) return nothing('There are already quotation templates.');
  return {
    writes: TEMPLATE_NAMES.map((n) => `New quotation template "${n}" (empty; add the products in Odoo).`),
    apply: async () => {
      for (const name of TEMPLATE_NAMES) {
        const same = (await c.call('sale.order.template', 'search_count', [[['name', '=', name]]], { context: { active_test: false } })) as number;
        if (same === 0) await c.call('sale.order.template', 'create', [{ name }]);
      }
      return 'Made three empty templates. Open each in Odoo (Sales > Configuration > Quotation Templates) and add the products.';
    },
  };
}

/** The truck the app matches to a tech by name: "Truck - <name>". */
export const truckNameFor = (name: string): string => `Truck - ${name.trim()}`;

async function truckPlan(c: CheckClient): Promise<FixPlan> {
  const have = (await c.call('stock.location', 'search_count', [[['usage', '=', 'internal'], ['name', 'ilike', 'truck']]]).catch(() => null)) as number | null;
  if (have === null) return nothing('Inventory is not installed or not readable, so there is nowhere to make a truck location.');
  if (have > 0) return nothing('There is already a truck location.');
  // Named after your Odoo profile, which is how the app finds your truck.
  let who = c.session.name?.trim() ?? '';
  if (!who && c.session.uid) {
    const [me] = (await c.call('res.users', 'read', [[c.session.uid]], { fields: ['name'] }).catch(() => [])) as { name?: string }[];
    who = me?.name?.trim() ?? '';
  }
  const name = who ? truckNameFor(who) : STARTER_TRUCK;
  return {
    writes: [`New Inventory location "${name}" (internal), under the warehouse's Stock location. The app finds your truck by your name.`],
    apply: async () => {
      const made = await ensureTruckLocation(c as never, name);
      return `Made ${made.label}. Other techs get theirs the same way, named Truck - and their name.`;
    },
  };
}

async function internalPlan(c: CheckClient): Promise<FixPlan> {
  const shown = (await c.call('stock.picking.type', 'search_count', [[['code', '=', 'internal']]]).catch(() => null)) as number | null;
  if (shown === null) return nothing('Inventory is not installed or not readable.');
  if (shown > 0) return nothing('Odoo already has an internal transfer operation type.');
  const hidden = (await c.call('stock.picking.type', 'search', [[['code', '=', 'internal'], ['active', '=', false]]], { context: { active_test: false } }).catch(() => [])) as number[];
  if (hidden.length === 0) return nothing('This Odoo has no internal transfer type at all. Turn on Storage Locations in Inventory > Configuration > Settings, then check again.');
  return {
    writes: [`Show ${hidden.length === 1 ? 'the hidden Internal Transfers operation type' : `the ${hidden.length} hidden Internal Transfers operation types`} (un-archive), the same as ticking Show in Inventory > Configuration > Operation Types.`],
    apply: async () => {
      await c.call('stock.picking.type', 'write', [hidden, { active: true }], { context: { active_test: false } });
      return 'Internal Transfers is shown. Hand to truck can use it now.';
    },
  };
}

async function closeRulesPlan(c: CheckClient): Promise<FixPlan> {
  const have = (await c.call('fsm.stage', 'fields_get', [], { attributes: ['type'] }).catch(() => null)) as Record<string, unknown> | null;
  if (!have || !('validate_field_ids' in have)) return nothing('Field Service Stage Validation is not installed. Install it in Odoo first.');
  const [stage] = (await c.call('fsm.stage', 'search_read', [[['stage_type', '=', 'order'], ['is_closed', '=', true]]], { fields: ['name', 'validate_field_ids'], order: 'sequence asc, id asc', limit: 1 })) as { id: number; name?: string; validate_field_ids?: unknown[] }[];
  if (!stage) return nothing('No closing stage found.');
  if (Array.isArray(stage.validate_field_ids) && stage.validate_field_ids.length > 0) return nothing(`The ${stage.name ?? 'closing'} stage already requires fields.`);
  const rows = (await c.call('ir.model.fields', 'search_read', [[['model', '=', 'fsm.order'], ['name', 'in', CLOSE_FIELDS.map((f) => f.name)]]], { fields: ['name'] })) as { id: number; name: string }[];
  if (rows.length === 0) return nothing('This Odoo has none of the job fields to require.');
  const labels = CLOSE_FIELDS.filter((f) => rows.some((r) => r.name === f.name)).map((f) => f.label);
  return {
    writes: [`On the ${stage.name ?? 'Completed'} stage, set Fields to Validate to: ${labels.join(', ')}. Odoo will then refuse to complete a job that has any of them empty.`],
    apply: async () => {
      await c.call('fsm.stage', 'write', [[stage.id], { validate_field_ids: rows.map((r) => [4, r.id]) }]);
      return `The ${stage.name ?? 'closing'} stage now requires ${labels.join(', ')}.`;
    },
  };
}

/** Reads Odoo and builds the plan for one fix. Writes nothing. */
export async function planFix(c: CheckClient, id: FixId): Promise<FixPlan> {
  switch (id) {
    case 'worker':
      return workerPlan(c);
    case 'discounts':
    case 'pricelists':
      return settingPlan(c, id);
    case 'templates':
      return templatesPlan(c);
    case 'truck':
      return truckPlan(c);
    case 'internal':
      return internalPlan(c);
    case 'closerules':
      return closeRulesPlan(c);
    case 'fsmequipment':
    case 'fsmtags':
      return fsmSwitchPlan(c, id);
  }
}
