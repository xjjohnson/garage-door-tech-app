/**
 * Payment terms (Net 30, due on receipt...) from Odoo's Invoicing app. The
 * list and each customer's term live in Odoo; the app only reads the list and
 * lets a manager pick one for a customer. New quotes and invoices take the
 * customer's term in Odoo itself, and "late" follows the due date Odoo works out.
 */
import type { OdooClient } from './odoo';

type Client = Pick<OdooClient, 'call'>;

export interface PaymentTerm {
  id: number;
  name: string;
}

const pair = (v: unknown): PaymentTerm | null => (Array.isArray(v) && typeof v[0] === 'number' && typeof v[1] === 'string' ? { id: v[0], name: v[1] } : null);

/** Odoo's payment terms, by name. Empty when this Odoo has none or the user can't read them. */
export async function fetchTerms(c: Client): Promise<PaymentTerm[]> {
  try {
    const rows = (await c.call('account.payment.term', 'search_read', [[]], { fields: ['name'], order: 'sequence, name', limit: 50 })) as { id: number; name?: unknown }[];
    return rows.filter((r) => typeof r.id === 'number' && typeof r.name === 'string' && r.name).map((r) => ({ id: r.id, name: r.name as string }));
  } catch {
    return [];
  }
}

/** The term on a customer's contact; null when none is set, undefined when this Odoo can't say. */
export async function fetchPartnerTerm(c: Client, partnerId: number): Promise<PaymentTerm | null | undefined> {
  try {
    const [row] = (await c.call('res.partner', 'read', [[partnerId]], { fields: ['property_payment_term_id'] })) as { property_payment_term_id?: unknown }[];
    if (!row || !('property_payment_term_id' in row)) return undefined;
    return pair(row.property_payment_term_id);
  } catch {
    return undefined;
  }
}

/** Sets (or, with null, clears) a customer's term. Odoo's own rights apply. */
export async function setPartnerTerm(c: Client, partnerId: number, termId: number | null): Promise<void> {
  await c.call('res.partner', 'write', [[partnerId], { property_payment_term_id: termId ?? false }]);
}
