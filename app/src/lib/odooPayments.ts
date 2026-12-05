/**
 * Today's money by how it was paid, read from Odoo's payments (account.payment)
 * so the end-of-day summary matches the books. Kept free of React.
 */
import type { PayMethod } from './invoices';
import type { OdooClient } from './odoo';

type Client = Pick<OdooClient, 'call'>;

export interface OdooPayTotals {
  /** Cents received, by method. */
  byMethod: Record<PayMethod, number>;
  /** Received in some other way (a payment made in Odoo itself, say), cents. */
  other: number;
  checks: number;
  count: number;
}

/** Odoo's refusal when this user has no rights on a model (needs the Invoicing group). */
export const isAccessDenied = (e: unknown) => /not allowed to access|access\s?denied|AccessError/i.test(e instanceof Error ? e.message : String(e));

let paymentsDenied = false;
/** True once Odoo has said this user can't read payments, so nothing asks again until sign-in changes. */
export const paymentsBlocked = () => paymentsDenied;
export const noteAccess = (e: unknown) => {
  if (isAccessDenied(e)) paymentsDenied = true;
};
export const resetPaymentAccess = () => {
  paymentsDenied = false;
};

const name = (v: unknown) => (Array.isArray(v) && typeof v[1] === 'string' ? v[1] : '');

/** Which of the five ways a payment came in. The app writes the way into the memo ("Cash App ref"); else the method line or journal name. */
export function methodOf(p: { memo?: unknown; payment_method_line_id?: unknown; journal_id?: unknown }): PayMethod | undefined {
  const text = [typeof p.memo === 'string' ? p.memo : '', name(p.payment_method_line_id), name(p.journal_id)].map((s) => s.toLowerCase());
  const rules: [RegExp, PayMethod][] = [
    [/cash\s*app/, 'cashapp'],
    [/venmo/, 'venmo'],
    [/zelle/, 'zelle'],
    [/cheque|check/, 'check'],
    [/\bcash\b/, 'cash'],
  ];
  for (const t of text) for (const [re, m] of rules) if (re.test(t)) return m;
  return undefined;
}

export const iso = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Customer payments dated the day of `dayStart` (ms), totalled by method. */
export async function odooPaymentsFor(client: Client, dayStart: number): Promise<OdooPayTotals> {
  // Dated today, or made in the app today: older app builds dated a payment by its UTC day, which an evening payment
  // (local time) lands a day late, so the time it was made is checked too.
  const none: OdooPayTotals = { byMethod: { cash: 0, check: 0, cashapp: 0, venmo: 0, zelle: 0 }, other: 0, checks: 0, count: 0 };
  if (paymentsDenied) return none;
  const utc = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
  const domain = [['payment_type', '=', 'inbound'], ['partner_type', '=', 'customer'], ['state', 'in', ['in_process', 'paid']], '|', ['date', '=', iso(dayStart)], '&', ['create_date', '>=', utc(dayStart)], ['create_date', '<', utc(dayStart + 24 * 3600 * 1000)]];
  const fields = ['amount', 'memo', 'journal_id', 'payment_method_line_id'];
  let rows: Record<string, unknown>[];
  try {
    rows = (await client.call('account.payment', 'search_read', [domain], { fields, limit: 500 })) as Record<string, unknown>[];
  } catch (e) {
    if (isAccessDenied(e)) {
      noteAccess(e);
      return none;
    }
    // An Odoo without the memo field: the method line and journal name still tell most of it.
    try {
      rows = (await client.call('account.payment', 'search_read', [domain], { fields: fields.filter((f) => f !== 'memo'), limit: 500 })) as Record<string, unknown>[];
    } catch (e2) {
      noteAccess(e2);
      if (isAccessDenied(e2)) return none;
      throw e2;
    }
  }
  const out: OdooPayTotals = { byMethod: { cash: 0, check: 0, cashapp: 0, venmo: 0, zelle: 0 }, other: 0, checks: 0, count: 0 };
  for (const r of Array.isArray(rows) ? rows : []) {
    const cents = Math.round((typeof r.amount === 'number' ? r.amount : 0) * 100);
    if (cents <= 0) continue;
    const m = methodOf(r);
    out.count++;
    if (m) {
      out.byMethod[m] += cents;
      if (m === 'check') out.checks++;
    } else out.other += cents;
  }
  return out;
}
