/**
 * Scrap a broken part off the truck: Odoo's own Scrap (stock.scrap) takes it
 * out of the truck's stock and writes it off. Only where Inventory is installed.
 */
import type { OdooClient } from './odoo';

type Client = Pick<OdooClient, 'call'>;

/** Scraps `qty` of a product from a location (the truck) in Odoo. Odoo's refusal (a tracked part needs its lot, or no stock there) is thrown as it says it. */
export async function scrapPart(c: Client, productId: number, qty: number, locationId: number): Promise<void> {
  if (qty <= 0) throw new Error('Scrap at least one.');
  const [p] = (await c.call('product.product', 'read', [[productId]], { fields: ['uom_id'] })) as { uom_id?: unknown }[];
  const uom = Array.isArray(p?.uom_id) && typeof p!.uom_id[0] === 'number' ? (p!.uom_id[0] as number) : undefined;
  const id = (await c.call('stock.scrap', 'create', [{ product_id: productId, scrap_qty: qty, location_id: locationId, ...(uom ? { product_uom_id: uom } : {}) }])) as number;
  await c.call('stock.scrap', 'action_validate', [[id]]);
}
