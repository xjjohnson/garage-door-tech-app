/**
 * Doors and openers Justin sells as Odoo equipment (OCA Field Service,
 * fsm.equipment). A part sold on an invoice that the tech ticked under
 * "Track as equipment" (on the warranty card) becomes an equipment record on the house's
 * Field Service location, with the warranty picked for the job written on
 * it. Equipment comes from what is sold, not from the inspection sheet.
 * Kept free of React.
 *
 * Safe by design: the caller sends only invoices made after the phone started
 * doing this, a sold item already in Odoo is updated rather than doubled
 * (found by a key in its notes), and only the block the app wrote in the
 * Notes is replaced, so anything typed there in Odoo stays. Odoo without
 * the equipment app is skipped quietly.
 */
import { addonHas } from './addonStatus';
import { FollowUpSettings, warrantyFor, Warranty } from './followups';
import { Invoice, invoiceNo, trackKey } from './invoices';
import type { OdooClient } from './odoo';
import { createOnce } from './addonCreate';
import { ensureLot } from './odooSerials';

type Caller = Pick<OdooClient, 'call'>;

export interface EquipmentItem {
  /** The phone's id for it, written in the notes so a later visit finds it. */
  key: string;
  name: string;
  /** The Odoo product it was sold as. */
  productId?: number;
  /** The serial number the tech typed for this unit; goes to the equipment's Serial # when Odoo has it, and is always written in the notes. */
  serial?: string;
  /** The lines the app writes in the notes. */
  lines: string[];
  /** The same warranty as real dates (ISO days), written to the add-on's warranty fields when it is installed. */
  warranty?: { start: string; partsEnd?: string; laborEnd?: string; source?: string };
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The real warranty date fields this Odoo's equipment has (found with fields_get), by what they hold. */
export interface WarrantyFields {
  /** OCA fieldservice_equipment_warranty: warranty_start_date. */
  start?: string;
  /** OCA warranty_end_date: the parts end. */
  partsEnd?: string;
  /** FS Crew add-on 1.2.0: fs_crew_labor_end. */
  laborEnd?: string;
}

/** Which warranty date fields exist, from a fields_get answer. A missing field is simply left out; nothing is turned on. */
export function warrantyFieldsIn(f: Record<string, { type?: string; readonly?: boolean }>): WarrantyFields {
  const ok = (n: string) => (f[n] && (f[n]!.type === 'date' || f[n]!.type === 'datetime') ? n : undefined);
  return { start: ok('warranty_start_date'), partsEnd: ok('warranty_end_date'), laborEnd: ok('fs_crew_labor_end') };
}

/** The date fields to write for an item: only those this Odoo has. Parts end goes to the OCA end date, labor end to the add-on's field. */
export function warrantyVals(item: Pick<EquipmentItem, 'warranty'>, fields?: WarrantyFields): Record<string, unknown> {
  const w = item.warranty;
  if (!w || !fields || (!w.partsEnd && !w.laborEnd)) return {};
  const out: Record<string, unknown> = {};
  if (fields.start && w.partsEnd) out[fields.start] = w.start;
  if (fields.partsEnd && w.partsEnd) out[fields.partsEnd] = w.partsEnd;
  if (fields.laborEnd && w.laborEnd) out[fields.laborEnd] = w.laborEnd;
  return out;
}

const dateOf = (ms: number) => new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

export function warrantyLines(w: Warranty | undefined, invoiceNumber?: string): string[] {
  if (!w || (!w.partsUntil && !w.laborUntil)) return [];
  const from = invoiceNumber ? ` (invoice ${invoiceNumber})` : '';
  return [
    ...(w.partsUntil ? [`Warranty on parts until ${dateOf(w.partsUntil)}${from}`] : []),
    ...(w.laborUntil ? [`Warranty on labor until ${dateOf(w.laborUntil)}${from}`] : []),
  ];
}

const START = '--- Johnsons app ---';
const END = '--- end ---';
const marker = (key: string) => `johnsons-equipment:${key}`;

/** The notes with the app's block replaced (or added at the end); whatever else was typed stays. */
export function mergeNotes(existing: string, item: Pick<EquipmentItem, 'key' | 'lines'>): string {
  const block = [START, marker(item.key), ...item.lines, END].join('\n');
  const a = existing.indexOf(START);
  const b = existing.indexOf(END);
  if (a >= 0 && b > a) return existing.slice(0, a) + block + existing.slice(b + END.length);
  return existing.trim() ? `${existing.trim()}\n\n${block}` : block;
}

export interface EquipmentReady {
  htmlNotes: boolean;
  product: boolean;
  /** This Odoo's equipment has a Serial # (OCA fieldservice_equipment_stock: lot_id, a stock lot). */
  lot?: boolean;
  /** Real warranty date fields found; absent or empty means the notes text is all there is. */
  dates?: WarrantyFields;
}

/** Whether this Odoo has equipment, and what its records can hold. Null when it doesn't. */
export async function equipmentReady(client: Caller): Promise<EquipmentReady | null> {
  try {
    const f = (await client.call('fsm.equipment', 'fields_get', [], { attributes: ['type', 'readonly'] })) as Record<string, { type?: string; readonly?: boolean }>;
    if (!f.location_id || !f.name) return null;
    return { htmlNotes: f.notes?.type === 'html', product: !!f.product_id, lot: f.lot_id?.type === 'many2one', dates: warrantyFieldsIn(f) };
  } catch {
    return null;
  }
}

/** The location a Field Service order is at. */
export async function orderLocation(client: Caller, orderId: number): Promise<number | undefined> {
  const [r] = (await client.call('fsm.order', 'read', [[orderId], ['location_id']])) as { location_id?: unknown }[];
  return Array.isArray(r?.location_id) ? (r.location_id[0] as number) : undefined;
}

const plain = (v: unknown) => (typeof v === 'string' ? v : '');
const toHtml = (t: string) => t.split('\n').map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') || '<br>'}</p>`).join('');
const fromHtml = (h: string) => h.replace(/<\/p>\s*<p>/g, '\n').replace(/<br\s*\/?>/g, '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * Puts each item on the location: updates the equipment this phone made for
 * it before (found by the key in its notes), else makes one. Returns how
 * many were written.
 */
export async function sendEquipment(client: Caller, locationId: number, items: EquipmentItem[], ready: EquipmentReady, orderId?: number): Promise<number> {
  if (!items.length) return 0;
  const there = (await client.call('fsm.equipment', 'search_read', [[['location_id', '=', locationId]]], { fields: ['name', 'notes'], limit: 200 })) as { id: number; name?: unknown; notes?: unknown }[];
  const notesOf = (r: { notes?: unknown }) => (ready.htmlNotes ? fromHtml(plain(r.notes)) : plain(r.notes));
  let n = 0;
  const ids: number[] = [];
  for (const item of items) {
    // Found by the key in its notes; failing that, a record on this house with the same name (made by hand or by
    // an older build) is taken over rather than made again, which Odoo refuses ("Equipment name already exists").
    const sameName = (r: { name?: unknown }) => typeof r.name === 'string' && r.name.trim().toLowerCase() === item.name.trim().toLowerCase();
    const match = there.find((r) => notesOf(r).includes(marker(item.key))) ?? there.find((r) => sameName(r) && !notesOf(r).includes(START));
    // The serial goes to the equipment's own Serial # when this Odoo has one (and the part is a product); the notes always carry it.
    const lotId = ready.lot && item.serial && item.productId ? await ensureLot(client, item.productId, item.serial) : null;
    const lotVals = lotId ? { lot_id: lotId, ...(ready.product ? { product_id: item.productId } : {}) } : {};
    const text = mergeNotes(match ? notesOf(match) : '', item);
    const notes = ready.htmlNotes ? toHtml(text) : text;
    if (match) {
      await client.call('fsm.equipment', 'write', [[match.id], { notes, ...lotVals, ...warrantyVals(item, ready.dates) }]);
      ids.push(match.id);
    } else {
      const make = async (name: string, requestId: string) => {
        const vals = { name, location_id: locationId, notes, ...(ready.product && item.productId ? { product_id: item.productId } : {}), ...lotVals, ...warrantyVals(item, ready.dates) };
        // With the add-on the item's own key is the request id, so a resend after a lost reply never makes two.
        return addonHas('request_ids') ? await createOnce(client, 'fsm.equipment', requestId, vals) : ((await client.call('fsm.equipment', 'create', [vals])) as number);
      };
      let made: number;
      try {
        made = await make(item.name, item.key);
      } catch (e) {
        if (!DUPLICATE_NAME.test(e instanceof Error ? e.message : String(e))) throw e;
        // The name is taken somewhere Odoo checks but this house's list doesn't show: make it again with the invoice's
        // number on the name (and a fresh request id, since the add-on may remember the failed one).
        made = await make(`${item.name} (${item.key.split(':')[0].slice(-6)}-${item.key.split(':').slice(1).join('')})`, `${item.key}:renamed`);
      }
      if (typeof made === 'number') ids.push(made);
    }
    n += 1;
  }
  if (orderId && ids.length) await linkEquipmentToOrder(client, orderId, ids);
  return n;
}

/** Puts the equipment on the order's own Equipments tab too. Quietly skipped when this Odoo's order has no such field. */
export async function linkEquipmentToOrder(client: Caller, orderId: number, equipmentIds: number[]): Promise<void> {
  try {
    const f = (await client.call('fsm.order', 'fields_get', [['equipment_ids']], { attributes: ['type'] })) as Record<string, unknown>;
    if (!f.equipment_ids) return;
    await client.call('fsm.order', 'write', [[orderId], { equipment_ids: equipmentIds.map((id) => [4, id]) }]);
  } catch {
    // The equipment is on the house either way.
  }
}

/** Odoo's refusal when an equipment name is taken. */
export const DUPLICATE_NAME = /name already exists|already exists/i;

const MAX_PER_LINE = 6;

/** Visits and labor are never equipment: inspections, tune-ups, service calls and the like. */
export const NOT_EQUIPMENT = /\b(inspection|tune-?\s?up|safety check|service call|trip charge|diagnostic|labor|labour|estimate|maintenance|visit)\b/i;
export const isTrackable = (label: string) => !NOT_EQUIPMENT.test(label);

/** Invoices made from this moment on keep their parts as equipment unless the tech unticks them; older ones stay as they were. */
export const TRACK_BY_DEFAULT_FROM = Date.UTC(2026, 10, 18, 5, 0);

/** The lines of an invoice kept as equipment in Odoo: the tech's own choice, else every part on a newer invoice. */
export function trackedKeys(inv: Pick<Invoice, 'lines' | 'createdAt' | 'warranty'>): string[] {
  if (inv.warranty?.tracked) return inv.warranty.tracked;
  if (inv.createdAt < TRACK_BY_DEFAULT_FROM) return [];
  return inv.lines.filter((l) => !l.display && l.cents > 0 && l.taxable && isTrackable(l.label)).map(trackKey);
}

/**
 * The equipment an invoice sells: each line the tech ticked under "Track as
 * equipment" on the job's warranty card (one record per unit), with the
 * warranty picked for the job. Nothing is guessed from categories.
 */
export function soldEquipment(inv: Pick<Invoice, 'id' | 'number' | 'odoo' | 'lines' | 'createdAt' | 'warranty' | 'source' | 'tier'>, settings: FollowUpSettings): EquipmentItem[] {
  const tracked = trackedKeys(inv);
  if (!tracked.length) return [];
  const wFor = warrantyFor(inv as Invoice, settings);
  const warranty = warrantyLines(wFor, invoiceNo(inv));
  const realWarranty = (w: Warranty | undefined): EquipmentItem['warranty'] => (w && (w.partsUntil || w.laborUntil) ? { start: isoDay(inv.createdAt), ...(w.partsUntil ? { partsEnd: isoDay(w.partsUntil) } : {}), ...(w.laborUntil ? { laborEnd: isoDay(w.laborUntil) } : {}), source: `Invoice ${invoiceNo(inv)}` } : undefined);
  const out: EquipmentItem[] = [];
  let i = -1;
  inv.lines.forEach((l) => {
    if (l.display) return;
    i++;
    if (!tracked.includes(trackKey(l)) || !l.taxable || !isTrackable(l.label)) return;
    const own = inv.warranty?.partMonths?.[trackKey(l)];
    const lineW = own === undefined ? wFor : warrantyFor({ ...(inv as Invoice), warranty: { ...inv.warranty, partsMonths: own } }, settings);
    const lineWarranty = own === undefined ? warranty : warrantyLines(lineW, invoiceNo(inv));
    const units = Math.min(MAX_PER_LINE, Math.max(1, Math.round(l.qty ?? 1)));
    const serials = (inv.warranty?.serials?.[trackKey(l)] ?? '').split(',').map((x) => x.trim());
    for (let u = 0; u < units; u++) {
      const serial = serials[u] || (units === 1 ? serials[0] : '') || undefined;
      out.push({
        key: `${inv.id}:${i}:${u}`,
        name: units > 1 ? `${l.label} ${u + 1}` : l.label,
        ...(l.productId ? { productId: l.productId } : {}),
        ...(serial ? { serial } : {}),
        lines: [`Sold: ${dateOf(inv.createdAt)} (invoice ${invoiceNo(inv)})`, ...(serial ? [`Serial: ${serial}`] : []), ...lineWarranty],
        ...(realWarranty(lineW) ? { warranty: realWarranty(lineW) } : {}),
      });
    }
  });
  return out;
}

/** A short fingerprint of what would be sent, so an unchanged invoice isn't sent again. */
export const equipmentKey = (items: EquipmentItem[]) => items.map((i) => `${i.key}|${i.name}|${i.lines.join('/')}`).join('\n');
