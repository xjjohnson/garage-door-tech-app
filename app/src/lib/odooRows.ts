/**
 * Reading what Odoo sends back: people, places, tasks and jobs turned into the
 * shapes the app uses, and the small helpers they share. Split from odoo.ts;
 * odoo.ts still re-exports all of it, so imports stay as they were.
 */
import { addressParts } from './geocode';
import type { OdooPartner } from './customerSync';
import type { Appointment } from './schedule';
import type { OdooProduct, OdooSession } from './odoo';

export interface OdooUser {
  id: number;
  name: string;
  login: string;
}

/** A customer to show on the map: one with an open quote, or one who owes on an invoice. */
export interface OdooPlace {
  kind: 'quote' | 'owed';
  /** The sale.order or account.move id. */
  id: number;
  /** "S00042" or "INV/2026/00007". */
  ref: string;
  partnerId: number;
  customer: string;
  address: string;
  phone: string;
  /** Quote total, or what's still owed, in cents. */
  cents: number;
  /** Where Odoo has the contact pinned, if it does. */
  lat?: number;
  lon?: number;
}

export interface OdooTask {
  id: number;
  name: string;
  customer: string;
  /** The customer's Odoo contact (res.partner id). */
  customerId?: number;
  /** The Field Service location's own name (usually the street address), when it isn't the customer's name. */
  place?: string;
  phone: string;
  address: string;
  /** Planned start, ms, if set. */
  start?: number;
  /** Deadline, ms, if set. */
  deadline?: number;
  stage: string;
  notes: string;
  assignees: number[];
  /** When work actually started on the job (Odoo's Actual Start, which the app fills when the tech taps Arrived), if it has. */
  arrivedAt?: number;
  /** How long it's planned to take, if Odoo says. */
  minutes?: number;
  /** The arrival window in minutes (Odoo's Earliest to Latest Request Date). 0 when Odoo has none; unset when this Odoo has no such fields. */
  windowMinutes?: number;
}

export const str = (v: unknown) => (typeof v === 'string' ? v : '');
export const toCents = (v: unknown) => (typeof v === 'number' ? Math.round(v * 100) : 0);

export const escapeHtml = (t: string) =>
  `<p>${t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p>`;

/** An address typed on the phone as Odoo's street, city and ZIP ("400 Main St, Kyle, TX 78640"). */
export function addressVals(address: string): Record<string, unknown> {
  const a = address.trim();
  if (!a) return { street: false, street2: false, city: false, zip: false };
  const p = addressParts(a);
  return { street: p.street || a, street2: false, city: p.city || false, zip: p.zip || false };
}

/** Only the values that are set, for a new record. */
export const filled = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== false));

export function toPartner(r: Record<string, unknown>): OdooPartner {
  const street = [str(r.street), str(r.street2)].filter(Boolean).join(' ');
  const address = [street, [str(r.city), str(r.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return {
    id: r.id as number,
    name: str(r.name),
    phone: str(r.phone) || str(r.mobile),
    email: str(r.email),
    address,
    notes: plainText(str(r.comment)),
    changedAt: odooTime(r.write_date) ?? 0,
  };
}

export function toProduct(r: Record<string, unknown>): OdooProduct {
  const price = typeof r.lst_price === 'number' ? r.lst_price : 0;
  return { id: r.id as number, name: str(r.name), code: str(r.default_code), cents: Math.max(0, Math.round(price * 100)) };
}

/** Odoo sends datetimes as "2026-11-12 14:00:00" in UTC, and dates as "2026-11-12". */
export function odooTime(v: unknown): number | undefined {
  if (typeof v !== 'string' || !v) return undefined;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return undefined;
  if (m[4] === undefined) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 9).getTime();
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0));
}

/** Odoo notes are HTML; keep the words. */
export function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function toTask(r: Record<string, unknown>, partners: Record<string, unknown>[], assignField: OdooSession['assignField']): OdooTask {
  const pid = Array.isArray(r.partner_id) ? (r.partner_id[0] as number) : undefined;
  const p = partners.find((x) => x.id === pid) ?? {};
  const address = [str(p.street), [str(p.city), str(p.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const a = r[assignField];
  const assignees = Array.isArray(a) ? (assignField === 'user_ids' ? (a as number[]) : [a[0] as number]) : [];
  return {
    id: r.id as number,
    name: str(r.name),
    customer: Array.isArray(r.partner_id) ? str(r.partner_id[1]) : '',
    ...(pid ? { customerId: pid } : {}),
    phone: str(r.partner_phone) || str(p.mobile) || str(p.phone),
    address,
    ...(odooTime(r.planned_date_begin) !== undefined ? { start: odooTime(r.planned_date_begin) } : {}),
    ...(odooTime(r.date_deadline) !== undefined ? { deadline: odooTime(r.date_deadline) } : {}),
    stage: Array.isArray(r.stage_id) ? str(r.stage_id[1]) : '',
    notes: plainText(str(r.description)),
    assignees: assignees.filter((n) => typeof n === 'number'),
  };
}

/**
 * The arrival window an order carries: minutes from its Earliest to its Latest
 * Request Date. 0 when both are empty (no window); undefined when the record
 * wasn't asked for them, so an Odoo without the fields never clears a window.
 */
export function windowOf(r: Record<string, unknown>): number | undefined {
  if (!('request_early' in r) || !('request_late' in r)) return undefined;
  const a = odooTime(r.request_early);
  const b = odooTime(r.request_late);
  return a !== undefined && b !== undefined && b > a ? Math.round((b - a) / 60_000) : 0;
}

/**
 * A Field Service order as a job. Its location is the house, usually named after the street; the customer is
 * the location's owner, who also has the phone number when the house has none of its own.
 */
export function orderToTask(r: Record<string, unknown>, locs: Record<string, unknown>[], owners: Record<string, unknown>[] = []): OdooTask {
  const lid = Array.isArray(r.location_id) ? (r.location_id[0] as number) : undefined;
  const l = locs.find((x) => x.id === lid) ?? {};
  const address = [str(l.street), [str(l.city), str(l.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const start = odooTime(r.scheduled_date_start) ?? odooTime(r.date_start);
  const ownerId = Array.isArray(l.owner_id) ? (l.owner_id[0] as number) : undefined;
  const owner = owners.find((o) => o.id === ownerId) ?? {};
  const place = Array.isArray(r.location_id) ? str(r.location_id[1]) : '';
  const customer = str(owner.name) || (Array.isArray(l.owner_id) ? str(l.owner_id[1]) : '') || place;
  const notes = [str(r.description), plainText(str(r.todo))].filter(Boolean).join('\n');
  return {
    id: r.id as number,
    name: str(r.name),
    customer,
    ...(ownerId ? { customerId: ownerId } : {}),
    ...(place && place !== customer ? { place } : {}),
    phone: str(l.mobile) || str(l.phone) || str(owner.mobile) || str(owner.phone),
    address,
    ...(start !== undefined ? { start } : {}),
    ...(odooTime(r.date_start) !== undefined ? { arrivedAt: odooTime(r.date_start) } : {}),
    stage: Array.isArray(r.stage_id) ? str(r.stage_id[1]) : '',
    notes: plainText(notes),
    assignees: Array.isArray(r.person_id) ? [r.person_id[0] as number] : [],
    ...(typeof r.scheduled_duration === 'number' && r.scheduled_duration > 0 ? { minutes: Math.round(r.scheduled_duration * 60) } : {}),
    ...(windowOf(r) !== undefined ? { windowMinutes: windowOf(r) } : {}),
  };
}

/** An Odoo job as a visit on the phone's schedule, so it shows with the day's other visits. */
export function taskToAppointment(t: OdooTask, now: number, existing?: Appointment): Appointment {
  const start = t.start ?? t.deadline ?? existing?.start ?? now;
  return {
    id: `odoo-${t.id}`,
    start,
    minutes: existing?.minutes ?? 60,
    ...(t.windowMinutes ? { windowMinutes: t.windowMinutes } : existing?.windowMinutes && t.windowMinutes === undefined ? { windowMinutes: existing.windowMinutes } : {}),
    ...(existing?.customerId ? { customerId: existing.customerId } : {}),
    ...(t.customerId ? { partnerId: t.customerId } : {}),
    ...(existing?.jobId ? { jobId: existing.jobId } : {}),
    name: t.customer || t.name,
    address: t.address,
    phone: t.phone,
    what: t.name,
    status: existing?.status ?? 'booked',
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}
