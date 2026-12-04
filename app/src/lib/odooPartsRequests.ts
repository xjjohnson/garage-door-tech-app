/**
 * A salesperson asks for parts. It goes through Odoo Purchasing as draft purchase orders the buyer
 * confirms. Only parts with no vendor become a to-do on the customer. Kept free of React.
 */
import { createManualFollowUp } from './odooFollowUps';
import type { OdooClient } from './odoo';
import { PARTS_REQUEST } from './odooOffice';
import { draftForVendor } from './odooPurchasing';

type Caller = Pick<OdooClient, 'call' | 'session'>;

export interface RequestedPart {
  name: string;
  qty: number;
  /** The Odoo product and its first vendor, when the part was picked from Odoo. */
  productId?: number;
  vendorId?: number;
  priceCents?: number;
}

/** "2 x Torsion spring" for one part; several parts become "2 x Torsion spring + 1 more". */
export function requestTitle(parts: RequestedPart[]): string {
  if (!parts.length) return PARTS_REQUEST;
  const first = `${parts[0].qty} x ${parts[0].name}`;
  return `${PARTS_REQUEST} ${first}${parts.length > 1 ? ` + ${parts.length - 1} more` : ''}`.slice(0, 120);
}

/** The words saved inside the to-do: every part with its quantity, then the note. */
export function requestNote(parts: RequestedPart[], note: string, by?: string): string {
  return [...parts.map((p) => `${p.qty} x ${p.name}`), by ? `Needed by ${by}` : '', note.trim()].filter(Boolean).join('\n');
}

/** What a request made: the draft purchase orders, and the to-do for parts that could not be ordered (no vendor in Odoo). */
export interface RequestResult {
  orders: { id: number; name: string }[];
  todoId?: number;
}

/**
 * Makes the request through Purchasing. Needs a customer and at least one part with a quantity above 0.
 * Each part Odoo knows a vendor for goes on a DRAFT purchase order to that vendor (one per vendor, linked to the
 * job when there is one); the buyer looks it over and confirms it. Parts with no vendor, or typed without a
 * product, become the old to-do on the customer so the buyer still sees them. Nothing is confirmed or sent from here.
 */
export async function requestParts(client: Caller, partnerId: number, parts: RequestedPart[], neededBy: number, note: string, byText?: string, opts: { customer?: string; jobOrderId?: number } = {}): Promise<RequestResult> {
  const real = parts.filter((p) => p.name.trim() && p.qty > 0);
  if (!partnerId) throw new Error('Pick the customer this is for.');
  if (!real.length) throw new Error('Add at least one part.');
  const byVendor = new Map<number, RequestedPart[]>();
  const left: RequestedPart[] = [];
  for (const p of real) {
    if (p.productId && p.vendorId) byVendor.set(p.vendorId, [...(byVendor.get(p.vendorId) ?? []), p]);
    else left.push(p);
  }
  const orders: RequestResult['orders'] = [];
  for (const [vendorId, list] of byVendor) {
    const po = await draftForVendor(client as OdooClient, vendorId, list.map((p) => ({ productId: p.productId!, name: p.name.trim(), qty: p.qty, priceCents: p.priceCents ?? 0 })), `Parts request: ${opts.customer || 'customer'}`, opts.jobOrderId);
    orders.push({ id: po.id, name: po.name });
    try {
      await client.call('purchase.order', 'message_post', [[po.id]], { body: `Parts request for ${opts.customer || 'a customer'}. ${[byText ? `Needed by ${byText}.` : '', note.trim()].filter(Boolean).join(' ')}`, message_type: 'comment', subtype_xmlid: 'mail.mt_note' });
    } catch {
      // The order stands without the note.
    }
  }
  const todoId = left.length ? await createManualFollowUp(client, partnerId, { title: requestTitle(left), note: requestNote(left, note, byText), due: neededBy }) : undefined;
  return { orders, ...(todoId !== undefined ? { todoId } : {}) };
}
