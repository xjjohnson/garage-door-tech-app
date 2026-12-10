/**
 * Ties jobs to their quotation, closes a job in the right stage, and links a
 * warranty callback to the job it is about. All of it is Odoo's own link
 * (Field Service Sale's sale_id on the job, and the invoice's Field Service
 * Orders list), so no add-on is needed. Kept free of React; the client is
 * passed in, so tests use a fake.
 *
 * Only jobs made since LINK_FROM are linked or closed this way, so an update
 * never reaches back into older jobs.
 */
import type { Job } from './jobs';
import type { OdooClient } from './odoo';
import { odooTime, toOdooTime } from './odoo';
import type { OdooJobRef } from './odooJobs';

type Client = Pick<OdooClient, 'call'> & Partial<Pick<OdooClient, 'session'>>;

/** Jobs saved before this moment are left alone (no quote link, always closed as Completed). */
export const LINK_FROM = Date.parse('2026-12-10T23:00:00Z');

export const linksOn = (job: Pick<Job, 'savedAt'>) => job.savedAt >= LINK_FROM;

/** The earlier job a warranty callback is about. */
export interface EarlierJob {
  id: number;
  name: string;
}

export type CloseStage = 'Completed' | 'Quote' | 'Warranty';

/** The sales order a job is tied to: the ticket's quotation, else the one picked when the job was made. */
export const orderIdOf = (job: Pick<Job, 'ticket' | 'odooOrder'>): number | undefined => job.ticket?.order?.id ?? job.odooOrder?.id;

const has = (c: Client, f: string) => (c.session ? c.session.fields.includes(f) : true);

/** Writes the quotation on the job (Odoo then lists the job on the quotation). Best effort: false when this Odoo can't. */
export async function linkOrderToJob(c: Client, ref: OdooJobRef, orderId: number): Promise<boolean> {
  if (ref.model !== 'fsm.order' || !has(c, 'sale_id')) return false;
  try {
    await c.call('fsm.order', 'write', [[ref.id], { sale_id: orderId }]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Which stage Work done closes the job in: Completed when it has an invoice,
 * Warranty when it is a callback about an earlier job, Quote when it holds a
 * saved estimate nobody has invoiced, else Completed.
 */
export async function stageToClose(c: Client, job: Pick<Job, 'ticket' | 'odooOrder' | 'earlierJob' | 'savedAt'>): Promise<CloseStage> {
  if (!linksOn(job)) return 'Completed';
  const orderId = orderIdOf(job);
  if (orderId) {
    try {
      const [o] = (await c.call('sale.order', 'read', [[orderId]], { fields: ['invoice_ids'] })) as { invoice_ids?: unknown }[];
      if (Array.isArray(o?.invoice_ids) && o.invoice_ids.length) return 'Completed';
    } catch {
      // Can't tell: treat it as not invoiced.
    }
  }
  if (job.earlierJob) return 'Warranty';
  const t = job.ticket;
  if (t?.estimateAt && t.order && !t.linked) return 'Quote';
  return 'Completed';
}

/** Moves the job to a closed stage by name ("Quote", "Warranty"), making the stage the first time. */
export async function closeAsStage(c: Client, ref: OdooJobRef, stage: Exclude<CloseStage, 'Completed'>, now: number): Promise<void> {
  const found = (await c.call('fsm.stage', 'search', [[['stage_type', '=', 'order'], ['name', '=ilike', stage]]], { limit: 1 })) as number[];
  const stageId = found[0] ?? ((await c.call('fsm.stage', 'create', [{ name: stage, stage_type: 'order', is_closed: true, sequence: 50 }])) as number);
  await c.call(ref.model, 'write', [[ref.id], { stage_id: stageId, ...(has(c, 'date_end') ? { date_end: toOdooTime(now) } : {}) }]);
}

/** Lists a job in an invoice's Field Service Orders table (the invoice may already be posted). */
export async function addJobToInvoice(c: Client, moveId: number, fsmId: number): Promise<void> {
  const [m] = (await c.call('account.move', 'read', [[moveId]], { fields: ['fsm_order_ids'] })) as { fsm_order_ids?: number[] }[];
  const all = new Set([...(m?.fsm_order_ids ?? []), fsmId]);
  await c.call('account.move', 'write', [[moveId], { fsm_order_ids: [[4, fsmId]], fsm_order_count: all.size }]);
}

/** The newest invoice a job is on, if any. */
export async function latestInvoiceOf(c: Client, fsmId: number): Promise<number | undefined> {
  const [o] = (await c.call('fsm.order', 'read', [[fsmId]], { fields: ['invoice_ids'] })) as { invoice_ids?: number[] }[];
  const ids = o?.invoice_ids ?? [];
  return ids.length ? Math.max(...ids) : undefined;
}

/**
 * A warranty callback closed with no bill goes on the invoice of the job it
 * is about. Best effort: with no invoice yet, the notes on both jobs stay.
 * Returns true when it was added.
 */
export async function addCallbackToInvoice(c: Client, callbackId: number, earlier: EarlierJob): Promise<boolean> {
  try {
    const inv = await latestInvoiceOf(c, earlier.id);
    if (!inv) return false;
    await addJobToInvoice(c, inv, callbackId);
    return true;
  } catch {
    return false;
  }
}

/** Closed jobs at the customer's houses, newest first: what a warranty callback can be about. */
export async function fetchEarlierJobs(c: Client, partnerId: number, limit = 5): Promise<(EarlierJob & { stage: string; when?: number })[]> {
  const rows = (await c.call('fsm.order', 'search_read', [['&', '|', ['location_id.owner_id', 'child_of', partnerId], ['location_id.partner_id', 'child_of', partnerId], ['stage_id.is_closed', '=', true]]], {
    fields: ['name', 'stage_id', 'date_end', 'write_date'],
    order: 'id desc',
    limit,
  })) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: r.id as number,
    name: typeof r.name === 'string' && r.name ? r.name : `#${r.id}`,
    stage: Array.isArray(r.stage_id) ? String(r.stage_id[1]) : '',
    ...(odooTime(r.date_end ?? r.write_date) !== undefined ? { when: odooTime(r.date_end ?? r.write_date) } : {}),
  }));
}

/** What is still under warranty at the customer's houses: the latest parts and labor end dates on their equipment. */
export interface Cover {
  laborUntil?: number;
  partsUntil?: number;
}

export async function fetchCover(c: Client, partnerId: number): Promise<Cover | undefined> {
  try {
    const f = Object.keys((await c.call('fsm.equipment', 'fields_get', [], { attributes: ['type'] })) as Record<string, unknown>);
    const fields = ['warranty_end_date', 'fs_crew_labor_end'].filter((x) => f.includes(x));
    if (!fields.length) return undefined;
    const rows = (await c.call('fsm.equipment', 'search_read', [['|', ['location_id.owner_id', 'child_of', partnerId], ['location_id.partner_id', 'child_of', partnerId]]], { fields, limit: 100 })) as Record<string, unknown>[];
    const day = (v: unknown) => (typeof v === 'string' && v.length >= 10 && !Number.isNaN(Date.parse(`${v.slice(0, 10)} 12:00:00`)) ? Date.parse(`${v.slice(0, 10)} 12:00:00`) : undefined);
    const latest = (k: string) => {
      const all = rows.map((r) => day(r[k])).filter((x): x is number => x !== undefined);
      return all.length ? Math.max(...all) : undefined;
    };
    const laborUntil = latest('fs_crew_labor_end');
    const partsUntil = latest('warranty_end_date');
    return laborUntil !== undefined || partsUntil !== undefined ? { ...(laborUntil !== undefined ? { laborUntil } : {}), ...(partsUntil !== undefined ? { partsUntil } : {}) } : undefined;
  } catch {
    return undefined;
  }
}

/** One line for the booking screen: what is covered, or that cover has ended. */
export function coverText(cover: Cover | undefined, now: number): { text: string; expired: boolean } | undefined {
  if (!cover) return undefined;
  const d = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const live = [cover.laborUntil !== undefined && cover.laborUntil >= now ? `labor until ${d(cover.laborUntil)}` : '', cover.partsUntil !== undefined && cover.partsUntil >= now ? `parts until ${d(cover.partsUntil)}` : ''].filter(Boolean);
  if (live.length) return { text: `Covered: ${live.join(', ')}`, expired: false };
  const last = Math.max(cover.laborUntil ?? 0, cover.partsUntil ?? 0);
  return { text: `Warranty ended ${d(last)}. This visit may need billing.`, expired: true };
}

/** Equipment at the customer's houses, so a callback can say which unit it is about. */
export interface Unit {
  id: number;
  name: string;
}

export async function fetchUnits(c: Client, partnerId: number, limit = 12): Promise<Unit[]> {
  try {
    const rows = (await c.call('fsm.equipment', 'search_read', [['|', ['location_id.owner_id', 'child_of', partnerId], ['location_id.partner_id', 'child_of', partnerId]]], { fields: ['name'], order: 'id desc', limit })) as Record<string, unknown>[];
    return rows.map((r) => ({ id: r.id as number, name: typeof r.name === 'string' && r.name ? r.name : `#${r.id}` }));
  } catch {
    return [];
  }
}

/** Puts the units on the job (Odoo's Equipments list). Best effort: false when this Odoo can't. */
export async function linkUnitsToJob(c: Client, ref: OdooJobRef, units: Unit[]): Promise<boolean> {
  if (ref.model !== 'fsm.order' || !units.length || !has(c, 'equipment_ids')) return false;
  try {
    await c.call('fsm.order', 'write', [[ref.id], { equipment_ids: units.map((u) => [4, u.id]) }]);
    return true;
  } catch {
    return false;
  }
}

/** What the parts taken for a job cost the business, in cents: quantity times each product's cost. Undefined when Odoo has no stock moves on jobs. */
export async function jobPartsCost(c: Client, fsmId: number): Promise<number | undefined> {
  try {
    const f = (await c.call('stock.move', 'fields_get', [], { attributes: ['type'] })) as Record<string, unknown>;
    if (!('fsm_order_id' in f)) return undefined;
    const qty = 'quantity' in f ? 'quantity' : 'product_uom_qty';
    const moves = (await c.call('stock.move', 'search_read', [[['fsm_order_id', '=', fsmId], ['state', '!=', 'cancel']]], { fields: ['product_id', qty] })) as Record<string, unknown>[];
    const ids = [...new Set(moves.map((m) => (Array.isArray(m.product_id) ? (m.product_id[0] as number) : 0)).filter(Boolean))];
    if (!ids.length) return 0;
    const prods = (await c.call('product.product', 'read', [ids], { fields: ['standard_price'] })) as Record<string, unknown>[];
    const cost = new Map(prods.map((p) => [p.id as number, typeof p.standard_price === 'number' ? p.standard_price : 0]));
    return Math.round(moves.reduce((sum, m) => sum + (Array.isArray(m.product_id) ? (cost.get(m.product_id[0] as number) ?? 0) : 0) * (typeof m[qty] === 'number' ? (m[qty] as number) : 0), 0) * 100);
  } catch {
    return undefined;
  }
}

/** A Warranty visit's cost goes in both jobs' notes, so what warranty costs can be read later. */
export function warrantyCostNote(callback: string, earlier: string, cents: number): { onCallback: string; onEarlier: string } {
  const money = `$${(cents / 100).toFixed(2)}`;
  return { onCallback: `Warranty cost: ${money} in parts at cost, for ${earlier} (from the app)`, onEarlier: `Warranty visit ${callback} cost ${money} in parts at cost (from the app)` };
}
