/**
 * Every other field Odoo lets you change on a part, described as data so a new one is one line: the part
 * editor draws them from this list and saves only what changed. A field this Odoo doesn't have (its app
 * isn't installed) is left out, so nothing fails. Choice lists for "pick one" fields come from Odoo itself.
 * One part at a time; the app never turns on an Odoo setting by itself.
 */
import type { OdooClient } from './odoo';

type Client = OdooClient;

export type Kind = 'text' | 'long' | 'html' | 'num' | 'whole' | 'bool' | 'select' | 'one' | 'many';

export interface FieldDef {
  name: string;
  label: string;
  kind: Kind;
  /** For one/many: the Odoo model to pick from. */
  relation?: string;
  domain?: unknown[];
  hint?: string;
  /** Only show when this other (yes/no) field is on. */
  showWhen?: string;
  /** Not changeable (shown only). */
  readOnly?: boolean;
}

export interface Card {
  title: string;
  defs: FieldDef[];
}

export type ExtraTab = 'general' | 'sales' | 'buy' | 'stock' | 'online' | 'notes';

/** What goes on each tab, beyond the fields the editor already has. */
export const EXTRA_CARDS: Record<ExtraTab, Card[]> = {
  general: [
    { title: 'Labels', defs: [{ name: 'product_tag_ids', label: 'Tags', kind: 'many', relation: 'product.tag' }, { name: 'is_favorite', label: 'Favorite', kind: 'bool' }] },
    { title: 'Warranty', defs: [{ name: 'warranty', label: 'Warranty length', kind: 'whole', hint: 'Shown with the part when it is sold.' }, { name: 'warranty_type', label: 'Warranty unit', kind: 'select' }] },
    { title: 'Maker', defs: [{ name: 'manufacturer_id', label: 'Manufacturer', kind: 'one', relation: 'res.partner' }, { name: 'manufacturer_name', label: "Maker's name for it", kind: 'text' }, { name: 'manufacturer_url', label: "Maker's web page", kind: 'text' }] },
  ],
  sales: [
    { title: 'Selling rules', defs: [
      { name: 'invoice_policy', label: 'Invoice on', kind: 'select' },
      { name: 'expense_policy', label: 'Re-invoice costs', kind: 'select' },
      { name: 'sale_line_warn', label: 'Warning on sales orders', kind: 'select' },
      { name: 'sale_line_warn_msg', label: 'Warning message', kind: 'long' },
      { name: 'compare_list_price', label: 'Compare-to price', kind: 'num', hint: 'A crossed-out "was" price.' },
    ] },
    { title: 'Field service', defs: [
      { name: 'field_service_tracking', label: 'When sold, create', kind: 'select' },
      { name: 'fsm_order_template_id', label: 'Job template', kind: 'one', relation: 'fsm.template' },
      { name: 'fsm_recurring_template_id', label: 'Repeat visit template', kind: 'one', relation: 'fsm.recurring.template' },
      { name: 'create_fsm_equipment', label: 'Create equipment when sold', kind: 'bool' },
    ] },
    { title: 'Projects and tasks', defs: [
      { name: 'service_tracking', label: 'Create on order', kind: 'select' },
      { name: 'service_type', label: 'Track service', kind: 'select' },
      { name: 'project_id', label: 'Project', kind: 'one', relation: 'project.project' },
      { name: 'project_template_id', label: 'Project template', kind: 'one', relation: 'project.project' },
      { name: 'task_template_id', label: 'Task template', kind: 'one', relation: 'project.task' },
    ] },
    { title: 'Suggestions on a quote', defs: [
      { name: 'optional_product_ids', label: 'Optional products', kind: 'many', relation: 'product.template' },
      { name: 'accessory_product_ids', label: 'Accessory products', kind: 'many', relation: 'product.product' },
      { name: 'alternative_product_ids', label: 'Alternative products', kind: 'many', relation: 'product.template' },
      { name: 'combo_ids', label: 'Combo choices', kind: 'many', relation: 'product.combo' },
    ] },
  ],
  buy: [
    { title: 'Buying rules', defs: [
      { name: 'purchase_method', label: 'Bill', kind: 'select' },
      { name: 'purchase_line_warn', label: 'Warning on purchase orders', kind: 'select' },
      { name: 'purchase_line_warn_msg', label: 'Warning message', kind: 'long' },
      { name: 'service_to_purchase', label: 'Subcontract service', kind: 'bool' },
    ] },
    { title: 'Books', defs: [
      { name: 'property_price_difference_account_id', label: 'Price difference account', kind: 'one', relation: 'account.account' },
      { name: 'account_tag_ids', label: 'Account tags', kind: 'many', relation: 'account.account.tag' },
    ] },
  ],
  stock: [
    { title: 'Tracking and people', defs: [
      { name: 'lot_valuated', label: 'Value stock by lot or serial', kind: 'bool' },
      { name: 'lot_sequence_id', label: 'Lot or serial number sequence', kind: 'one', relation: 'ir.sequence' },
      { name: 'responsible_id', label: 'Responsible', kind: 'one', relation: 'res.users' },
    ] },
    { title: 'Shipping and customs', defs: [
      { name: 'hs_code', label: 'HS code', kind: 'text' },
      { name: 'country_of_origin', label: 'Country of origin', kind: 'one', relation: 'res.country' },
    ] },
    { title: 'Notes on paperwork', defs: [
      { name: 'description_pickingin', label: 'Note on receipts', kind: 'long' },
      { name: 'description_pickingout', label: 'Note on deliveries', kind: 'long' },
    ] },
    { title: 'Packagings and locations', defs: [
      { name: 'uom_ids', label: 'Packagings', kind: 'many', relation: 'uom.uom' },
      { name: 'property_stock_inventory', label: 'Inventory location', kind: 'one', relation: 'stock.location' },
      { name: 'property_stock_production', label: 'Production location', kind: 'one', relation: 'stock.location' },
    ] },
  ],
  online: [
    { title: 'Website', defs: [
      { name: 'is_published', label: 'Published on the website', kind: 'bool' },
      { name: 'website_ribbon_id', label: 'Ribbon', kind: 'one', relation: 'product.ribbon' },
      { name: 'public_categ_ids', label: 'Website categories', kind: 'many', relation: 'product.public.category' },
      { name: 'website_sequence', label: 'Order on the shop page', kind: 'whole' },
    ] },
    { title: 'Stock on the website', defs: [
      { name: 'allow_out_of_stock_order', label: 'Sell when out of stock', kind: 'bool' },
      { name: 'show_availability', label: 'Show quantity available', kind: 'bool' },
      { name: 'available_threshold', label: 'Show "only a few left" at', kind: 'whole', showWhen: 'show_availability' },
      { name: 'out_of_stock_message', label: 'Out-of-stock message', kind: 'html' },
    ] },
    { title: 'Words on the website', defs: [
      { name: 'description_ecommerce', label: 'Shop description', kind: 'html' },
      { name: 'website_description', label: 'Page text', kind: 'html' },
    ] },
    { title: 'Search engines', defs: [
      { name: 'website_meta_title', label: 'Search title', kind: 'text' },
      { name: 'website_meta_description', label: 'Search description', kind: 'long' },
      { name: 'website_meta_keywords', label: 'Search keywords', kind: 'text' },
      { name: 'seo_name', label: 'Web address name', kind: 'text' },
    ] },
  ],
  notes: [{ title: 'Internal notes', defs: [{ name: 'description', label: 'Notes about this part', kind: 'html', hint: 'Only your team sees these.' }] }],
};

export const allDefs = (): FieldDef[] => (Object.values(EXTRA_CARDS) as Card[][]).flatMap((cs) => cs.flatMap((c) => c.defs));

export type Val = string | boolean | number | number[] | null;
export type Values = Record<string, Val>;

export interface Extras {
  /** Fields this Odoo has, with their choice list for "pick one of a few". */
  present: Map<string, { selection?: [string, string][] }>;
  values: Values;
  /** The name of the linked record for each "pick one" field. */
  oneNames: Record<string, string>;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Odoo keeps formatted text as HTML. We show and edit it as plain lines. */
export const htmlToText = (h: string) =>
  h
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const textToHtml = (t: string) => (t.trim() ? t.trim().split(/\n{1,}/).map((l) => `<p>${escapeHtml(l)}</p>`).join('') : false);

export async function readExtras(c: Client, productId: number): Promise<Extras> {
  const defs = allDefs();
  const info = (await c.call('product.product', 'fields_get', [defs.map((d) => d.name)], { attributes: ['type', 'selection', 'readonly'] }).catch(() => ({}))) as Record<string, { type?: string; selection?: [string, string][]; readonly?: boolean }>;
  const present = new Map<string, { selection?: [string, string][] }>();
  for (const d of defs) if (info[d.name]) present.set(d.name, { selection: info[d.name].selection });
  const names = [...present.keys()];
  const values: Values = {};
  const oneNames: Record<string, string> = {};
  if (names.length === 0) return { present, values, oneNames };
  const [r] = (await c.call('product.product', 'read', [[productId]], { fields: names })) as Record<string, unknown>[];
  for (const d of defs) {
    if (!present.has(d.name)) continue;
    const v = r?.[d.name];
    switch (d.kind) {
      case 'bool': values[d.name] = v === true; break;
      case 'num': case 'whole': values[d.name] = typeof v === 'number' ? String(v) : ''; break;
      case 'select': values[d.name] = typeof v === 'string' ? v : ''; break;
      case 'html': values[d.name] = htmlToText(str(v)); break;
      case 'one':
        values[d.name] = Array.isArray(v) && typeof v[0] === 'number' ? v[0] : null;
        if (Array.isArray(v) && typeof v[0] === 'number') oneNames[d.name] = str(v[1]);
        break;
      case 'many': values[d.name] = Array.isArray(v) ? (v.filter((x) => typeof x === 'number') as number[]).sort((a, b) => a - b) : []; break;
      default: values[d.name] = str(v);
    }
  }
  return { present, values, oneNames };
}

const sameList = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Only what changed, as Odoo's field names and write values. */
export function extraChanges(present: Extras['present'], was: Values, now: Values): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const d of allDefs()) {
    if (!present.has(d.name) || d.readOnly) continue;
    const a = was[d.name];
    const b = now[d.name];
    if (b === undefined) continue;
    switch (d.kind) {
      case 'many': if (!sameList((a as number[]) ?? [], ([...(b as number[])] as number[]).sort((x, y) => x - y))) out[d.name] = [[6, 0, b as number[]]]; break;
      case 'one': if (a !== b) out[d.name] = (b as number | null) || false; break;
      case 'bool': if (a !== b) out[d.name] = b; break;
      case 'num': case 'whole': if (a !== b) { const n = parseFloat(String(b)); out[d.name] = Number.isNaN(n) ? 0 : d.kind === 'whole' ? Math.round(n) : n; } break;
      case 'select': if (a !== b) out[d.name] = b || false; break;
      case 'html': if (a !== b) out[d.name] = textToHtml(String(b)); break;
      default: if (a !== b) out[d.name] = String(b).trim() || false;
    }
  }
  return out;
}

export async function saveExtras(c: Client, productId: number, vals: Record<string, unknown>): Promise<number> {
  const n = Object.keys(vals).length;
  if (n) await c.call('product.product', 'write', [[productId], vals]);
  return n;
}

export interface Opt {
  id: number;
  name: string;
}

/** The records a "pick one or several" field can point at, with the already chosen ones always included. */
export async function relationOptions(c: Client, relation: string, domain: unknown[] | undefined, chosen: number[]): Promise<Opt[]> {
  const rows = (await c.call(relation, 'search_read', [domain ?? []], { fields: ['display_name'], limit: 200, order: 'display_name' }).catch(() => [])) as { id: number; display_name?: unknown }[];
  const out = rows.map((r) => ({ id: r.id, name: str(r.display_name) || `#${r.id}` }));
  const missing = chosen.filter((id) => !out.some((o) => o.id === id));
  if (missing.length) {
    const more = (await c.call(relation, 'read', [missing], { fields: ['display_name'] }).catch(() => [])) as { id: number; display_name?: unknown }[];
    for (const m of more) out.unshift({ id: m.id, name: str(m.display_name) || `#${m.id}` });
  }
  return out;
}

export interface ChangeLine {
  field: string;
  from: string;
  to: string;
}
export interface ChangeEntry {
  id: number;
  date: string;
  who: string;
  text: string;
  lines: ChangeLine[];
}

/** Odoo's own record of who changed what on the part (its chatter), newest first. */
export async function readChanges(c: Client, templateId: number): Promise<ChangeEntry[]> {
  if (!templateId) return [];
  const msgs = (await c.call('mail.message', 'search_read', [[['model', '=', 'product.template'], ['res_id', '=', templateId]]], { fields: ['date', 'author_id', 'body', 'tracking_value_ids', 'message_type'], order: 'id desc', limit: 30 }).catch(() => [])) as { id: number; date?: unknown; author_id?: unknown; body?: unknown; tracking_value_ids?: number[] }[];
  const tvIds = msgs.flatMap((m) => m.tracking_value_ids ?? []);
  const tvs = tvIds.length
    ? ((await c.call('mail.tracking.value', 'read', [tvIds], { fields: ['field_id', 'old_value_char', 'new_value_char', 'old_value_float', 'new_value_float', 'old_value_integer', 'new_value_integer'] }).catch(() => [])) as Record<string, unknown>[])
    : [];
  const byId = new Map(tvs.map((t) => [t.id as number, t]));
  const show = (c1: unknown, f: unknown, i: unknown) => (c1 ? String(c1) : typeof f === 'number' && f !== 0 ? String(f) : typeof i === 'number' && i !== 0 ? String(i) : '');
  return msgs.map((m) => ({
    id: m.id,
    date: str(m.date).slice(0, 16),
    who: Array.isArray(m.author_id) ? str(m.author_id[1]) : '',
    text: htmlToText(str(m.body)),
    lines: (m.tracking_value_ids ?? []).flatMap((id) => {
      const t = byId.get(id);
      if (!t) return [];
      const f = Array.isArray(t.field_id) ? str(t.field_id[1]) : '';
      return [{ field: f, from: show(t.old_value_char, t.old_value_float, t.old_value_integer), to: show(t.new_value_char, t.new_value_float, t.new_value_integer) }];
    }),
  }));
}
