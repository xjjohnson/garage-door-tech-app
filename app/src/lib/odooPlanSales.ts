/**
 * Maintenance plans sold as an Odoo product (OCA Field Service Sale Recurring,
 * fieldservice_sale_recurring). A service product in Odoo set to "Create a
 * recurring order" with a recurring template named like the plan makes Odoo
 * itself create the repeating visits when the quotation is confirmed. The phone
 * then puts that product on the ticket as the plan's fee line and finishes the
 * repeat Odoo made (first visit, end date, start) instead of making its own.
 * Nothing is set up in Odoo by the app: the product and its template are made by
 * the owner. Without the app, or without a product for the plan, the phone's own
 * repeat and free-text fee line are used as before. Kept free of React.
 */
import { addMonths, DAY } from './planSetup';
import { locationFor } from './odooJobs';
import { setRepeatState } from './odooRecurring';
import type { OdooClient } from './odoo';
import { toOdooTime } from './odoo';

type Client = Pick<OdooClient, 'call' | 'session'>;

const fieldsOf = async (c: Client, model: string): Promise<Record<string, { selection?: unknown }>> => {
  try {
    return (await c.call(model, 'fields_get', [], { attributes: ['type', 'selection'] })) as Record<string, { selection?: unknown }>;
  } catch {
    return {};
  }
};

/** Whether this Odoo can sell a plan: products can create a recurring order, and orders and repeats are linked. */
export async function saleRecurringOn(c: Client): Promise<boolean> {
  if (c.session.kind !== 'oca') return false;
  const [product, line, repeat, order] = await Promise.all([fieldsOf(c, 'product.template'), fieldsOf(c, 'sale.order.line'), fieldsOf(c, 'fsm.recurring'), fieldsOf(c, 'sale.order')]);
  const options = product.field_service_tracking?.selection;
  const recurring = Array.isArray(options) && options.some((o) => Array.isArray(o) && o[0] === 'recurring');
  return recurring && 'fsm_recurring_template_id' in product && 'fsm_recurring_id' in line && 'sale_line_id' in repeat && 'fsm_location_id' in order;
}

/** The product (variant id) set to create a recurring order from a template named like the plan, if the owner made one. */
export async function planProduct(c: Client, planName: string): Promise<number | undefined> {
  try {
    const [row] = (await c.call('product.product', 'search_read', [[['product_tmpl_id.field_service_tracking', '=', 'recurring'], ['product_tmpl_id.fsm_recurring_template_id.name', '=', planName], ['sale_ok', '=', true]]], { fields: ['id'], limit: 1 })) as { id: number }[];
    return row?.id;
  } catch {
    return undefined;
  }
}

/** The plans that have such a product, by name, for the setup check. */
export async function plansWithProducts(c: Client, planNames: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const n of planNames) if (await planProduct(c, n)) out.push(n);
  return out;
}

export type OrderRepeat = { kind: 'made'; id: number } | { kind: 'waiting' } | { kind: 'none' };

/**
 * What Odoo did with the plan's product on this quotation: made the repeat
 * (confirmed), will make it when the quotation is confirmed (waiting), or the
 * quotation has no such line, or was confirmed without making one (none).
 */
export async function repeatOfOrder(c: Client, orderId: number, planName: string): Promise<OrderRepeat> {
  const lines = (await c.call('sale.order.line', 'search_read', [[['order_id', '=', orderId], ['product_id.product_tmpl_id.field_service_tracking', '=', 'recurring'], ['product_id.product_tmpl_id.fsm_recurring_template_id.name', '=', planName]]], { fields: ['fsm_recurring_id'] })) as { fsm_recurring_id?: unknown }[];
  if (!lines.length) return { kind: 'none' };
  const made = lines.find((l) => Array.isArray(l.fsm_recurring_id));
  if (made) return { kind: 'made', id: (made.fsm_recurring_id as number[])[0] };
  const [row] = (await c.call('sale.order', 'read', [[orderId]], { fields: ['state'] })) as { state?: string }[];
  return row?.state === 'draft' || row?.state === 'sent' ? { kind: 'waiting' } : { kind: 'none' };
}

/**
 * Finishes the repeat Odoo made from the sale: the first visit one interval
 * after today, the end of the term, the plan's job type, then starts it. Odoo
 * left it not started, with the order's expected date as its start.
 */
export async function finishRepeat(c: Client, repeatId: number, o: { now: number; everyMonths: number; end?: number; jobTypeId?: number }): Promise<void> {
  const have = Object.keys(await fieldsOf(c, 'fsm.recurring'));
  const vals: Record<string, unknown> = {
    start_date: toOdooTime(addMonths(o.now, o.everyMonths)),
    ...(o.end !== undefined && have.includes('end_date') ? { end_date: toOdooTime(o.end + DAY) } : {}),
    ...(o.jobTypeId && have.includes('fsm_order_template_id') ? { fsm_order_template_id: o.jobTypeId } : {}),
  };
  await c.call('fsm.recurring', 'write', [[repeatId], vals]);
  await setRepeatState(c, repeatId, 'start');
}

/** Who the plan is for: the customer and the house the visits are at. */
export interface PlanWho {
  customer: string;
  address: string;
}

/**
 * The plan's product and the house (service location) for the quotation, when
 * this Odoo sells plans and the owner made a product for this one; otherwise
 * undefined and the ticket keeps its free-text fee line.
 */
export async function soldPlan(c: Client, partnerId: number, planName: string, who: PlanWho): Promise<{ productId: number; locationId: number } | undefined> {
  try {
    if (!(await saleRecurringOn(c))) return undefined;
    const productId = await planProduct(c, planName);
    if (!productId) return undefined;
    return { productId, locationId: await locationFor(c as OdooClient, partnerId, who) };
  } catch {
    return undefined;
  }
}
