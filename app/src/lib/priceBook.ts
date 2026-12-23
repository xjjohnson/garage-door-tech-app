/**
 * The price book: every product Odoo can sell, kept on the phone so it opens
 * with no signal, grouped by the online store's categories (Odoo's product
 * categories for anything not in one). Favorites are each
 * tech's own (kept per Odoo login), and "Frequently used" is what was sold
 * most on recent Odoo orders. Kept free of React so it can be tested directly.
 */

import { plainText } from './odooRows';
import type { PhotoRef } from './productPhotos';

export const PRICE_BOOK_STORAGE_KEY = 'price-book/v1';
export const PRICE_BOOK_FAVORITES_KEY = 'price-book-favorites/v1';

/** Labor and other services, or parts and materials. */
export type ItemKind = 'service' | 'material';

export interface PriceBookItem {
  /** Odoo product.product id. */
  id: number;
  name: string;
  /** Internal reference, if any. */
  code: string;
  /** Sales price in cents. */
  cents: number;
  kind: ItemKind;
  /** Its eCommerce category in Odoo when it has one, else its product category without the root, e.g. ["Openers", "Genie Operators"]. Empty when uncategorised. */
  category: string[];
  /** The other eCommerce categories it is also in. */
  also?: string[][];
  /** The longer text from the online store, as plain words. */
  details?: string;
  /** Its last change in Odoo, as digits, so a changed photo is read again. */
  stamp?: string;
  /** The sales description, if any. */
  description: string;
  /** The product's own name without its variant, set only when it has one (e.g. "Roller Long Stem"). */
  baseName?: string;
  /** What tells this variant apart, from its attribute values (e.g. "Nylon, 2 in"). Set only for variants. */
  variant?: string;
}

/** An eCommerce category in Odoo, for its picture and its place in the list. */
export interface Shelf {
  id: number;
  path: string[];
  stamp: string;
}

export interface PriceBook {
  items: PriceBookItem[];
  /** The eCommerce categories, in the online store's order. */
  shelves?: Shelf[];
  /** The Odoo database it came from ("url|db"), so its photos are never mixed with another's. */
  source?: string;
  /** Product ids sold most on recent Odoo orders, most first. */
  frequent: number[];
  /** When it was last fetched from Odoo, ms. 0 = never. */
  fetchedAt: number;
}

export const EMPTY_PRICE_BOOK: PriceBook = { items: [], frequent: [], fetchedAt: 0 };

/** Favorite product ids per tech, keyed by techKey(). */
export type Favorites = Record<string, number[]>;

/** One tech's key for favorites: the Odoo server and user, or "phone" when not signed in. */
export function techKey(session: { url: string; db: string; uid: number } | null | undefined): string {
  return session ? `${session.url}|${session.db}|${session.uid}` : 'phone';
}

/**
 * "All / Saleable / Openers" → ["Openers"]: drops the root category every
 * product shares (Odoo's "All", and "Saleable" under it when everything is in it).
 */
export function categoryPaths(names: string[]): string[][] {
  const split = names.map((n) =>
    n
      .split('/')
      .map((p) => p.trim())
      .filter(Boolean),
  );
  // Drop the leading parts every path shares, while some path still goes deeper.
  let drop = 0;
  const nonEmpty = split.filter((p) => p.length > 0);
  for (;;) {
    const first = nonEmpty[0]?.[drop];
    if (first === undefined) break;
    if (!nonEmpty.every((p) => p[drop] === first)) break;
    if (!nonEmpty.some((p) => p.length > drop + 1)) break;
    drop++;
  }
  return split.map((p) => p.slice(drop));
}

/** Search text: lower case, words. */
function words(s: string): string[] {
  return s.toLowerCase().split(/\s+/).filter(Boolean);
}

/** Items whose name, code, category or description has every word typed. */
export function searchItems(items: PriceBookItem[], query: string): PriceBookItem[] {
  const ws = words(query);
  if (ws.length === 0) return [];
  return items.filter((i) => {
    const hay = `${i.name} ${i.variant ?? ''} ${i.code} ${[i.category, ...(i.also ?? [])].flat().join(' ')} ${i.description}`.toLowerCase();
    return ws.every((w) => hay.includes(w));
  });
}

/** What sits at one level of the category tree: the sub-categories, then the items right in it. */
export function categoryLevel(items: PriceBookItem[], path: string[], shelves: Shelf[] = []): { folders: { name: string; count: number }[]; items: PriceBookItem[] } {
  const counts = new Map<string, number>();
  const here: PriceBookItem[] = [];
  for (const i of items) {
    // Where it goes from here, once each, for a product in several categories.
    const next = new Set([i.category, ...(i.also ?? [])].filter((c) => path.every((p, n) => c[n] === p)).map((c) => c[path.length]));
    for (const n of next) {
      if (n === undefined) here.push(i);
      else counts.set(n, (counts.get(n) ?? 0) + 1);
    }
  }
  // The online store's order first, then the rest by name.
  const place = new Map(shelves.filter((s) => s.path.length === path.length + 1 && path.every((p, n) => s.path[n] === p)).map((s, n) => [s.path[path.length]!, n]));
  const at = (name: string) => place.get(name) ?? place.size;
  const folders = [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => at(a.name) - at(b.name) || a.name.localeCompare(b.name));
  return { folders, items: sortByName(here) };
}

/**
 * The pictures to try for a category's tile: its own eCommerce picture, then
 * the photos of the first few products in it.
 */
export function tilePhotos(book: Pick<PriceBook, 'items' | 'shelves'>, path: string[]): PhotoRef[] {
  const shelf = book.shelves?.find((s) => s.path.length === path.length && s.path.every((p, n) => p === path[n]));
  const inside = book.items.filter((i) => [i.category, ...(i.also ?? [])].some((c) => path.every((p, n) => c[n] === p)));
  return [...(shelf ? [{ of: 'category' as const, id: shelf.id, stamp: shelf.stamp, size: 512 as const }] : []), ...sortByName(inside).slice(0, 4).map((i) => itemPhoto(i))];
}

/** A product's own photo. */
export const itemPhoto = (i: Pick<PriceBookItem, 'id' | 'stamp'>, size: PhotoRef['size'] = 128): PhotoRef => ({ of: 'product', id: i.id, stamp: i.stamp ?? '', size });

/** Every small photo the price book shows, to keep on the phone for when there is no signal. */
export const bookPhotos = (book: PriceBook): PhotoRef[] => [...(book.shelves ?? []).map((s): PhotoRef => ({ of: 'category', id: s.id, stamp: s.stamp, size: 512 })), ...book.items.map((i) => itemPhoto(i))];

export function sortByName(items: PriceBookItem[]): PriceBookItem[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name));
}

/** The items for these ids, in that order, skipping ones no longer in the book. */
export function itemsByIds(items: PriceBookItem[], ids: number[]): PriceBookItem[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  return ids.flatMap((id) => {
    const i = byId.get(id);
    return i ? [i] : [];
  });
}

/** Product ids by how often they were sold, most first (ties by first seen). */
export function rankFrequent(productIds: number[], limit = 8): number[] {
  const counts = new Map<number, number>();
  for (const id of productIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => id);
}

export function toggleFavorite(favs: Favorites, key: string, id: number): Favorites {
  const mine = favs[key] ?? [];
  return { ...favs, [key]: mine.includes(id) ? mine.filter((x) => x !== id) : [...mine, id] };
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string') : []);

function parseItem(v: unknown): PriceBookItem[] {
  if (!v || typeof v !== 'object') return [];
  const x = v as Record<string, unknown>;
  if (typeof x.id !== 'number' || typeof x.name !== 'string') return [];
  return [
    {
      id: x.id,
      name: x.name,
      code: str(x.code),
      cents: typeof x.cents === 'number' && x.cents > 0 ? Math.round(x.cents) : 0,
      kind: x.kind === 'service' ? 'service' : 'material',
      category: strings(x.category),
      ...(Array.isArray(x.also) && x.also.length ? { also: x.also.map(strings) } : {}),
      description: str(x.description),
      ...(str(x.details) ? { details: str(x.details) } : {}),
      ...(str(x.stamp) ? { stamp: str(x.stamp) } : {}),
      ...(str(x.variant) && str(x.baseName) ? { baseName: str(x.baseName), variant: str(x.variant) } : {}),
    },
  ];
}

export function parsePriceBook(raw: string | null): PriceBook {
  try {
    const d = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    if (!d || typeof d !== 'object' || Array.isArray(d)) return EMPTY_PRICE_BOOK;
    return {
      items: Array.isArray(d.items) ? d.items.flatMap(parseItem) : [],
      ...(Array.isArray(d.shelves) ? { shelves: d.shelves.flatMap((s): Shelf[] => (typeof s?.id === 'number' ? [{ id: s.id, path: strings(s.path), stamp: str(s.stamp) }] : [])) } : {}),
      ...(str(d.source) ? { source: str(d.source) } : {}),
      frequent: Array.isArray(d.frequent) ? d.frequent.filter((n): n is number => typeof n === 'number') : [],
      fetchedAt: typeof d.fetchedAt === 'number' ? d.fetchedAt : 0,
    };
  } catch {
    return EMPTY_PRICE_BOOK;
  }
}

export function parseFavorites(raw: string | null): Favorites {
  try {
    const d = raw ? (JSON.parse(raw) as unknown) : null;
    if (!d || typeof d !== 'object' || Array.isArray(d)) return {};
    const out: Favorites = {};
    for (const [k, v] of Object.entries(d as Record<string, unknown>)) {
      if (Array.isArray(v)) out[k] = v.filter((n): n is number => typeof n === 'number');
    }
    return out;
  } catch {
    return {};
  }
}

/** "Updated 3:05 pm" / "Updated Nov 10"; "Not loaded from Odoo yet" when never. */
export function fetchedLabel(at: number, now: number): string {
  if (!at) return 'Not loaded from Odoo yet';
  const d = new Date(at);
  const sameDay = new Date(now).toDateString() === d.toDateString();
  if (sameDay) {
    const h = d.getHours();
    const m = String(d.getMinutes()).padStart(2, '0');
    return `Updated ${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
  }
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `Updated ${months[d.getMonth()]} ${d.getDate()}`;
}

/**
 * What tells a variant apart. Odoo's product.product `name` is the plain
 * template name; its `display_name` adds the attribute values in brackets,
 * "[CODE] Roller Long Stem (Nylon, 2 in)". Empty for a product with no variants.
 */
export function variantOf(name: string, displayName: string): string {
  const rest = displayName.replace(/^\[[^\]]*\]\s*/, '').trim();
  if (!name || !rest.startsWith(name)) return '';
  const m = /^\s*\((.+)\)\s*$/.exec(rest.slice(name.length));
  return m ? m[1]!.trim() : '';
}

/** The items in order, with a heading item before each run of variants of one product, so the list can group them. */
export function groupVariants(items: PriceBookItem[]): ({ heading: string } | { item: PriceBookItem })[] {
  const out: ({ heading: string } | { item: PriceBookItem })[] = [];
  let last = '';
  for (const item of items) {
    if (item.variant && item.baseName && item.baseName !== last) out.push({ heading: item.baseName });
    last = item.variant && item.baseName ? item.baseName : '';
    out.push({ item });
  }
  return out;
}

/** "2026-12-06 04:29:00" as "20261206042900". */
const digits = (v: unknown) => str(v).replace(/\D/g, '');

/** The eCommerce categories with their full paths, in the online store's order. None when Odoo has no online store, or won't show them. */
async function fetchShelves(client: PriceBookSource): Promise<Shelf[]> {
  try {
    const rows = (await client.call('product.public.category', 'search_read', [[]], { fields: ['name', 'parent_id', 'write_date'], limit: 1000, order: 'sequence, name, id' })) as Record<string, unknown>[];
    const byId = new Map(rows.map((r) => [r.id as number, r]));
    return rows.map((r) => {
      const path: string[] = [];
      const seen = new Set<number>();
      for (let c: Record<string, unknown> | undefined = r; c && !seen.has(c.id as number); c = Array.isArray(c.parent_id) ? byId.get(c.parent_id[0] as number) : undefined) {
        seen.add(c.id as number);
        path.unshift(str(c.name));
      }
      return { id: r.id as number, path, stamp: digits(r.write_date) };
    });
  } catch {
    return [];
  }
}

/** The fields we read about a product, in the shape Odoo returns them. */
export function toItem(r: Record<string, unknown>, category: string[], store: string[][] = []): PriceBookItem {
  const price = typeof r.lst_price === 'number' ? r.lst_price : 0;
  const base = str(r.name);
  const variant = variantOf(base, str(r.display_name));
  return {
    id: r.id as number,
    name: variant ? `${base} (${variant})` : base,
    ...(variant ? { baseName: base, variant } : {}),
    code: str(r.default_code),
    cents: Math.max(0, Math.round(price * 100)),
    kind: r.type === 'service' ? 'service' : 'material',
    category: store[0] ?? category,
    ...(store.length > 1 ? { also: store.slice(1) } : {}),
    description: str(r.description_sale).trim(),
    ...(plainText(str(r.description_ecommerce)) ? { details: plainText(str(r.description_ecommerce)).slice(0, 3000) } : {}),
    ...(digits(r.write_date) ? { stamp: digits(r.write_date) } : {}),
  };
}

/** Just what fetchPriceBook needs from the Odoo client, so tests can fake it. */
export interface PriceBookSource {
  session: { url?: string; db?: string; productFields: string[]; apps: { products: boolean; sales: boolean } };
  call: (model: string, method: string, args: unknown[], kwargs?: Record<string, unknown>) => Promise<unknown>;
}

/** Reads every product Odoo can sell (up to 2000) and what sold most on the last 500 order lines. */
export async function fetchPriceBook(client: PriceBookSource, now: number): Promise<PriceBook> {
  if (!client.session.apps.products) return { ...EMPTY_PRICE_BOOK, fetchedAt: now };
  const pf = client.session.productFields;
  const optional = ['default_code', 'categ_id', 'type', 'description_sale', 'display_name', 'write_date', 'public_categ_ids', 'description_ecommerce'].filter((f) => pf.includes(f));
  const domain = pf.includes('sale_ok') ? [['sale_ok', '=', true]] : [];
  const rows = (await client.call('product.product', 'search_read', [domain], { fields: ['name', 'lst_price', ...optional], limit: 2000, order: 'name asc' })) as Record<string, unknown>[];
  const names = rows.map((r) => (Array.isArray(r.categ_id) && typeof r.categ_id[1] === 'string' ? r.categ_id[1] : ''));
  const paths = categoryPaths(names);
  const shelves = pf.includes('public_categ_ids') ? await fetchShelves(client) : [];
  const items = rows.map((r, n) => {
    const mine = Array.isArray(r.public_categ_ids) ? r.public_categ_ids : [];
    return toItem(r, paths[n]!, shelves.filter((s) => mine.includes(s.id)).map((s) => s.path));
  });
  let frequent: number[] = [];
  if (client.session.apps.sales) {
    try {
      const lines = (await client.call('sale.order.line', 'search_read', [[['state', 'in', ['sale', 'done']], ['product_id', '!=', false]]], { fields: ['product_id'], limit: 500, order: 'id desc' })) as Record<string, unknown>[];
      const sold = lines.flatMap((l) => (Array.isArray(l.product_id) && typeof l.product_id[0] === 'number' ? [l.product_id[0]] : []));
      const known = new Set(items.map((i) => i.id));
      frequent = rankFrequent(sold.filter((id) => known.has(id)));
    } catch {
      // Frequently used is a nice-to-have; the book still loads without it.
    }
  }
  const { url, db } = client.session;
  return { items, ...(shelves.length ? { shelves } : {}), ...(url && db ? { source: `${url}|${db}` } : {}), frequent, fetchedAt: now };
}

/**
 * The company's default sales tax in Odoo as a percent ("8.25"), for the
 * phone's own estimate while offline (Odoo applies the real tax). Undefined
 * when there is none, or it isn't a plain percent.
 */
export async function fetchSaleTaxPercent(client: PriceBookSource): Promise<string | undefined> {
  const [co] = (await client.call('res.company', 'search_read', [[]], { fields: ['account_sale_tax_id'], limit: 1 })) as Record<string, unknown>[];
  const ref = co?.account_sale_tax_id;
  const id = Array.isArray(ref) && typeof ref[0] === 'number' ? ref[0] : undefined;
  if (!id) return undefined;
  const [tax] = (await client.call('account.tax', 'read', [[id]], { fields: ['amount', 'amount_type'] })) as Record<string, unknown>[];
  if (tax?.amount_type !== 'percent' || typeof tax.amount !== 'number') return undefined;
  return String(Math.round(tax.amount * 10_000) / 10_000);
}
