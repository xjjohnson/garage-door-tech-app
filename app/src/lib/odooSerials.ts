/**
 * Serial numbers, only for parts Odoo tracks by serial (Inventory's Track by
 * "Each one" on the product). The app never turns tracking on. A part with no
 * tracking never asks for one. Kept free of React.
 */
import type { OdooClient } from './odoo';

type Client = Pick<OdooClient, 'call'>;

const known = new Map<number, boolean>();

/** For tests. */
export const forgetSerialChecks = () => known.clear();

/** True when Odoo says this product is tracked by serial number. An Odoo with no tracking field, or an unreadable product, is "no". */
export async function needsSerial(c: Client, productId: number): Promise<boolean> {
  const hit = known.get(productId);
  if (hit !== undefined) return hit;
  try {
    const [r] = (await c.call('product.product', 'read', [[productId]], { fields: ['tracking'] })) as { tracking?: unknown }[];
    const yes = r?.tracking === 'serial';
    known.set(productId, yes);
    return yes;
  } catch {
    return false;
  }
}

/** Makes sure Odoo has a lot (serial) record for the part, so the serial shows in Inventory. Returns its id; null when it can't be made. */
export async function ensureLot(c: Client, productId: number, serial: string): Promise<number | null> {
  const name = serial.trim();
  if (!name) return null;
  try {
    const there = (await c.call('stock.lot', 'search', [[['name', '=', name], ['product_id', '=', productId]]], { limit: 1 })) as number[];
    if (there[0]) return there[0];
    return (await c.call('stock.lot', 'create', [{ name, product_id: productId }])) as number;
  } catch {
    return null;
  }
}
