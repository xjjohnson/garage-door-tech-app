/**
 * One part, edited on one page (product.product in Odoo): photo, name, sell
 * price, cost, category, sales description, barcode, whether it can be sold or
 * bought, its vendors, and its reorder levels. One part at a time, never in
 * bulk. Only base Odoo fields. The app never turns on Odoo's Track Inventory
 * or works out tax: taxes are shown as Odoo has them.
 */
import type { OdooClient } from './odoo';
import { partVendors, VendorPrice } from './odooPurchasing';

type Client = OdooClient;

export interface ProductForm {
  name: string;
  priceCents: number;
  costCents: number;
  categoryId: number | null;
  description: string;
  barcode: string;
  canSell: boolean;
  canBuy: boolean;
  /** Odoo's own taxes on the part (ids). The app never works out tax. */
  salesTaxIds: number[];
  purchaseTaxIds: number[];
}

export interface ProductPage {
  id: number;
  /** The part's product template, which vendor price rows hang on. */
  templateId: number;
  form: ProductForm;
  categoryName: string;
  /** Odoo's own tax names, shown as they are. */
  salesTaxes: string[];
  purchaseTaxes: string[];
  onHand: number | null;
  hasPhoto: boolean;
  vendors: VendorPrice[];
  /** The part's first reorder rule, when Odoo has one (min and max). */
  reorder: { id: number; min: number; max: number } | null;
  /** Which of these fields this Odoo has, so a missing one is hidden rather than failing. */
  has: Set<string>;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' ? v : 0);
const cents = (v: unknown) => Math.round(num(v) * 100);
const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number').sort((a, b) => a - b) : []);
const m2o = (v: unknown): [number, string] | null => (Array.isArray(v) && typeof v[0] === 'number' ? [v[0], str(v[1])] : null);

const FIELDS = ['name', 'list_price', 'standard_price', 'categ_id', 'description_sale', 'barcode', 'sale_ok', 'purchase_ok', 'taxes_id', 'supplier_taxes_id', 'qty_available', 'image_128'];

async function taxNames(c: Client, ids: unknown): Promise<string[]> {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  try {
    const rows = (await c.call('account.tax', 'read', [ids as number[]], { fields: ['name'] })) as { name?: unknown }[];
    return rows.map((r) => str(r.name)).filter(Boolean);
  } catch {
    return [];
  }
}

export async function readProductPage(c: Client, id: number): Promise<ProductPage> {
  const have = (await c.call('product.product', 'fields_get', [FIELDS], { attributes: ['type'] }).catch(() => ({}))) as Record<string, unknown>;
  const fields = FIELDS.filter((f) => f in have);
  const [r] = (await c.call('product.product', 'read', [[id]], { fields: fields.length ? fields : ['name', 'list_price'] })) as Record<string, unknown>[];
  if (!r) throw new Error('Odoo no longer has this part.');
  const cat = m2o(r.categ_id);
  const pv = await partVendors(c, id).then((v) => v, () => ({ templateId: 0, rows: [] as VendorPrice[] }));
  const vendors = pv.rows;
  const op = (await c.call('stock.warehouse.orderpoint', 'search_read', [[['product_id', '=', id]]], { fields: ['product_min_qty', 'product_max_qty'], limit: 1 }).catch(() => [])) as { id: number; product_min_qty?: unknown; product_max_qty?: unknown }[];
  return {
    id,
    templateId: pv.templateId,
    form: { name: str(r.name), priceCents: cents(r.list_price), costCents: cents(r.standard_price), categoryId: cat?.[0] ?? null, description: str(r.description_sale), barcode: str(r.barcode), canSell: r.sale_ok !== false, canBuy: r.purchase_ok !== false, salesTaxIds: ids(r.taxes_id), purchaseTaxIds: ids(r.supplier_taxes_id) },
    categoryName: cat?.[1] ?? '',
    salesTaxes: await taxNames(c, r.taxes_id),
    purchaseTaxes: await taxNames(c, r.supplier_taxes_id),
    onHand: 'qty_available' in r ? num(r.qty_available) : null,
    hasPhoto: typeof r.image_128 === 'string' && r.image_128.length > 0,
    vendors,
    reorder: op[0] ? { id: op[0].id, min: num(op[0].product_min_qty), max: num(op[0].product_max_qty) } : null,
    has: new Set(fields),
  };
}

export interface TaxChoice {
  id: number;
  name: string;
}

/** Odoo's taxes for sales or purchases. Empty when Odoo won't say. */
export async function listTaxes(c: Client, use: 'sale' | 'purchase'): Promise<TaxChoice[]> {
  try {
    const rows = (await c.call('account.tax', 'search_read', [[['type_tax_use', '=', use]]], { fields: ['name'], order: 'sequence, name', limit: 100 })) as { id: number; name?: unknown }[];
    return rows.filter((r) => str(r.name)).map((r) => ({ id: r.id, name: str(r.name) }));
  } catch {
    return [];
  }
}

export async function listCategories(c: Client): Promise<{ id: number; name: string }[]> {
  try {
    const rows = (await c.call('product.category', 'search_read', [[]], { fields: ['complete_name'], order: 'complete_name asc', limit: 200 })) as { id: number; complete_name?: unknown }[];
    return rows.map((r) => ({ id: r.id, name: str(r.complete_name) }));
  } catch {
    return [];
  }
}

const same = (a: number[], b: number[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** Only the fields that changed, as Odoo's field names. */
export function productChanges(was: ProductForm, now: ProductForm, has: Set<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (now.name.trim() && now.name.trim() !== was.name) out.name = now.name.trim();
  if (now.priceCents !== was.priceCents) out.list_price = now.priceCents / 100;
  if (now.costCents !== was.costCents) out.standard_price = now.costCents / 100;
  if (now.categoryId !== was.categoryId && now.categoryId) out.categ_id = now.categoryId;
  if (has.has('description_sale') && now.description !== was.description) out.description_sale = now.description || false;
  if (now.barcode.trim() !== was.barcode) out.barcode = now.barcode.trim() || false;
  if (has.has('sale_ok') && now.canSell !== was.canSell) out.sale_ok = now.canSell;
  if (has.has('taxes_id') && !same(now.salesTaxIds, was.salesTaxIds)) out.taxes_id = [[6, 0, now.salesTaxIds]];
  if (has.has('supplier_taxes_id') && !same(now.purchaseTaxIds, was.purchaseTaxIds)) out.supplier_taxes_id = [[6, 0, now.purchaseTaxIds]];
  if (has.has('purchase_ok') && now.canBuy !== was.canBuy) out.purchase_ok = now.canBuy;
  return out;
}

/** Saves what changed on one part, plus its reorder levels when they changed. Returns how many things were written. */
export async function saveProductPage(c: Client, page: ProductPage, now: ProductForm, reorder?: { min: number; max: number }): Promise<number> {
  const vals = productChanges(page.form, now, page.has);
  let n = 0;
  if (Object.keys(vals).length) {
    await c.call('product.product', 'write', [[page.id], vals]);
    n += Object.keys(vals).length;
  }
  if (reorder && page.reorder && (reorder.min !== page.reorder.min || reorder.max !== page.reorder.max)) {
    await c.call('stock.warehouse.orderpoint', 'write', [[page.reorder.id], { product_min_qty: reorder.min, product_max_qty: reorder.max }]);
    n += 1;
  }
  return n;
}

/** The part's photo (a data URL or base64), written to Odoo as its picture. */
export async function setProductPhoto(c: Client, id: number, data: string): Promise<void> {
  await c.call('product.product', 'write', [[id], { image_1920: data.replace(/^data:[^,]*,/, '') }]);
}
