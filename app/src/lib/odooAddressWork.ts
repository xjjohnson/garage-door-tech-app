/**
 * What we've done at a delivery address. Every invoice the app makes records
 * its delivery address in Odoo (partner_shipping_id), so the invoices at an
 * address are the ones pointing at it. Older invoices with no delivery address
 * are left out rather than guessed. Reads only.
 */
import { Caller, fetchHouseHistory, houseAtAddress, HouseVisit } from './odooHouse';

export interface AddressInvoice {
  id: number;
  name: string;
  /** Invoice date, ms. */
  date?: number;
  /** Cents. */
  total: number;
  /** Cents still owed. */
  owed: number;
}

export interface AddressWork {
  invoices: AddressInvoice[];
  /** Cents, all invoices at the address. */
  total: number;
  lastDate?: number;
}

const m2oId = (v: unknown): number => (Array.isArray(v) && typeof v[0] === 'number' ? v[0] : 0);
const cents = (v: unknown): number => (typeof v === 'number' ? Math.round(v * 100) : 0);
const day = (v: unknown): number | undefined => {
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(v) : null;
  return m ? new Date(+m[1], +m[2] - 1, +m[3], 12).getTime() : undefined;
};

/** Posted invoices (not credit notes) for each of these address contacts, newest first. */
export async function fetchAddressWork(c: Caller, addressIds: number[]): Promise<Record<number, AddressWork>> {
  const out: Record<number, AddressWork> = {};
  if (!addressIds.length) return out;
  const rows = (await c.call('account.move', 'search_read', [[['move_type', '=', 'out_invoice'], ['state', '=', 'posted'], ['partner_shipping_id', 'in', addressIds]]], {
    fields: ['name', 'invoice_date', 'amount_total', 'amount_residual', 'partner_shipping_id'],
    order: 'invoice_date desc, id desc',
    limit: 1000,
  })) as Record<string, unknown>[];
  for (const r of rows) {
    const at = m2oId(r.partner_shipping_id);
    if (!at) continue;
    const w = (out[at] ??= { invoices: [], total: 0 });
    const inv: AddressInvoice = { id: r.id as number, name: typeof r.name === 'string' ? r.name : `#${r.id}`, date: day(r.invoice_date), total: cents(r.amount_total), owed: cents(r.amount_residual) };
    w.invoices.push(inv);
    w.total += inv.total;
    if (inv.date !== undefined && (w.lastDate === undefined || inv.date > w.lastDate)) w.lastDate = inv.date;
  }
  return out;
}

/** Jobs at the customer's house with this street, if Odoo has one (Field Service). */
export async function fetchAddressJobs(c: Caller, partnerId: number, address: string): Promise<HouseVisit[]> {
  const house = await houseAtAddress(c, partnerId, address);
  return house ? (await fetchHouseHistory(c, house, undefined, Date.now(), 20)).visits : [];
}

const shortDay = (ms: number, now: number): string => {
  const d = new Date(ms);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) });
};
export { shortDay as addressDay };

/** "3 invoices · last Oct 4 · $1,240", or "No invoices yet". */
export function workSummary(w: AddressWork | undefined, money: (cents: number) => string, now: number = Date.now()): string {
  if (!w || w.invoices.length === 0) return 'No invoices yet';
  const n = w.invoices.length;
  return [`${n} invoice${n === 1 ? '' : 's'}`, w.lastDate !== undefined ? `last ${shortDay(w.lastDate, now)}` : '', money(w.total)].filter(Boolean).join(' · ');
}
