/**
 * Business details shared by every phone, kept in Odoo: one small settings
 * file (JSON) attached to the company record (res.company), so no Odoo add-on
 * is needed. Holds the name, phone, Cash App, Venmo, Zelle and review link.
 * Any phone reads it; only the owner (an Odoo admin or Field Service manager)
 * edits it, from "Your business". Kept free of React.
 */
import { addonHas } from './addonStatus';
import { DiscountPreset } from './discounts';
import { Business, EMPTY_BUSINESS, parseBusiness } from './invoices';
import type { OdooClient } from './odoo';

export const SETTINGS_FILE = 'johnsons-settings.json';

type Caller = Pick<OdooClient, 'call' | 'session'>;

const toBase64 = (s: string) => btoa(unescape(encodeURIComponent(s)));
const fromBase64 = (b: string) => decodeURIComponent(escape(atob(b)));

export interface SharedSettings {
  business: Business;
}

/** The signed-in user's company. */
export async function myCompany(client: Caller): Promise<number> {
  const [u] = (await client.call('res.users', 'read', [[client.session.uid]], { fields: ['company_id'] })) as { company_id?: unknown }[];
  const c = u?.company_id;
  const id = Array.isArray(c) ? c[0] : c;
  if (typeof id !== 'number') throw new Error('Odoo did not say which company this user belongs to.');
  return id;
}

async function findFile(client: Caller, company: number): Promise<{ id: number; datas: string } | null> {
  const rows = (await client.call('ir.attachment', 'search_read', [[['res_model', '=', 'res.company'], ['res_id', '=', company], ['name', '=', SETTINGS_FILE]]], { fields: ['datas'], limit: 1, order: 'id desc' })) as { id: number; datas?: string | false }[];
  const r = rows[0];
  return r ? { id: r.id, datas: typeof r.datas === 'string' ? r.datas : '' } : null;
}

/** The business details as the add-on keeps them (fs_crew_business), in the app's own names. */
export interface AddonBusiness {
  name: string;
  phone: string;
  cashtag: string;
  venmo: string;
  zelle: string;
  reviewUrl: string;
  textOnMyWay: string;
  textEta: string;
  textConfirm: string;
  textReview: string;
  planHeading: string;
  paymentsHeading: string;
  customerTypes: string[];
  useOdooLogo: boolean;
  /** "garage_doors", "other" or "" (not picked). */
  industry: string;
  discountPresets: number[];
  remindersOn: boolean;
  followUpMonths: number;
  warrantyNoticeDays: number;
}

const s = (v: unknown) => (typeof v === 'string' ? v : '');
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function parseAddonBusiness(raw: unknown): AddonBusiness | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    name: s(r.name), phone: s(r.phone), cashtag: s(r.cashtag), venmo: s(r.venmo), zelle: s(r.zelle), reviewUrl: s(r.reviewUrl),
    textOnMyWay: s(r.textOnMyWay), textEta: s(r.textEta), textConfirm: s(r.textConfirm), textReview: s(r.textReview),
    planHeading: s(r.planHeading), paymentsHeading: s(r.paymentsHeading),
    customerTypes: Array.isArray(r.customerTypes) ? r.customerTypes.filter((x): x is string => typeof x === 'string' && !!x.trim()) : [],
    useOdooLogo: r.useOdooLogo === true,
    industry: s(r.industry),
    discountPresets: Array.isArray(r.discountPresets) ? r.discountPresets.filter((x): x is number => typeof x === 'number' && x > 0 && x <= 100) : [],
    remindersOn: r.remindersOn === true,
    followUpMonths: n(r.followUpMonths),
    warrantyNoticeDays: n(r.warrantyNoticeDays),
  };
}

/** What the add-on last said about reminders (the app stops making its own follow-up to-dos when `on`). */
let reminders = { on: false, followUpMonths: 0, warrantyNoticeDays: 0 };
export const addonReminders = () => reminders;

/** The business details from the add-on's real company fields, or null when the add-on isn't there or doesn't answer. */
export async function readAddonBusiness(client: Caller): Promise<AddonBusiness | null> {
  if (!addonHas('business_settings')) return null;
  try {
    const b = parseAddonBusiness(await client.call('res.company', 'fs_crew_business', []));
    if (b) lastReal = b;
    if (b) reminders = { on: b.remindersOn, followUpMonths: b.followUpMonths, warrantyNoticeDays: b.warrantyNoticeDays };
    return b;
  } catch {
    return null;
  }
}

/** What the add-on last said, so the screen can tell when it is blank but the phone has values. */
let lastReal: AddonBusiness | null = null;

const COPY_KEYS = ['cashtag', 'venmo', 'zelle', 'reviewUrl', 'textOnMyWay', 'textEta', 'textConfirm', 'textReview', 'planHeading', 'paymentsHeading'] as const;

/** Whether the owner has details on this phone that the add-on's form does not have yet (nothing is copied until they tap). */
export function needsCopyToAddon(b: Business): boolean {
  if (!lastReal || !addonHas('owner_settings')) return false;
  const real = lastReal as unknown as Record<string, string>;
  const mine = b as unknown as Record<string, string | undefined>;
  return COPY_KEYS.some((k) => !(real[k] ?? '').trim() && !!(mine[k] ?? '').trim());
}

const pctPreset = (p: number): DiscountPreset => ({ label: `${p}%`, pct: p });

/**
 * The add-on's discount percents as presets. When the old file holds the same percents (with its own names
 * and any dollar-off presets), the old list is kept: it says more.
 */
export function mergeDiscounts(real: number[], old: DiscountPreset[] | undefined): DiscountPreset[] | undefined {
  if (!real.length) return old;
  const oldPcts = (old ?? []).flatMap((d) => (d.pct !== undefined ? [d.pct] : []));
  const same = real.length === oldPcts.length && real.every((p) => oldPcts.includes(p));
  return same ? old : real.map(pctPreset);
}

/**
 * The details with the add-on's real fields first. A field that is empty there falls back to the old
 * settings file, so nothing seems to vanish. The name and phone stay as typed (the add-on cannot save
 * them) and come from the company only when empty.
 */
export function mergeBusiness(real: AddonBusiness, old: Business | null): Business {
  const o = old ?? EMPTY_BUSINESS;
  const pick = (r: string, f: string | undefined) => r.trim() || f || '';
  const discounts = mergeDiscounts(real.discountPresets, o.discounts);
  const types = real.customerTypes.length ? real.customerTypes : o.customerTypes;
  const textConfirm = pick(real.textConfirm, o.textConfirm);
  const planHeading = pick(real.planHeading, o.planHeading);
  const paymentsHeading = pick(real.paymentsHeading, o.paymentsHeading);
  return {
    name: o.name || real.name,
    phone: o.phone || real.phone,
    cashtag: pick(real.cashtag, o.cashtag),
    venmo: pick(real.venmo, o.venmo),
    zelle: pick(real.zelle, o.zelle),
    reviewUrl: pick(real.reviewUrl, o.reviewUrl),
    textOnMyWay: pick(real.textOnMyWay, o.textOnMyWay),
    textEta: pick(real.textEta, o.textEta),
    textReview: pick(real.textReview, o.textReview),
    ...(textConfirm ? { textConfirm } : {}),
    ...(discounts ? { discounts } : {}),
    ...(planHeading ? { planHeading } : {}),
    ...(paymentsHeading ? { paymentsHeading } : {}),
    ...(types ? { customerTypes: types } : {}),
    ...(real.useOdooLogo || o.useOdooLogo ? { useOdooLogo: true } : o.useOdooLogo === false ? { useOdooLogo: false } : {}),
  };
}

/** The values fs_crew_save_business takes (the app's names; only the settings it lists). */
export function toAddonValues(b: Business): Record<string, unknown> {
  const pcts = (b.discounts ?? []).flatMap((d) => (d.pct !== undefined && d.pct > 0 && d.pct <= 100 ? [d.pct] : []));
  // The add-on refuses a handle with a space and a link without http(s)://, and one refused field stops the whole save, so tidy them first.
  const handle = (v: string) => v.replace(/\s+/g, '');
  const link = (v: string) => (v.trim() && !/^https?:\/\//i.test(v.trim()) ? `https://${v.trim()}` : v.trim());
  return {
    cashtag: handle(b.cashtag), venmo: handle(b.venmo), zelle: b.zelle, reviewUrl: link(b.reviewUrl),
    textOnMyWay: b.textOnMyWay, textEta: b.textEta, textConfirm: b.textConfirm ?? '', textReview: b.textReview,
    planHeading: b.planHeading ?? '', paymentsHeading: b.paymentsHeading ?? '',
    customerTypes: b.customerTypes ?? [], useOdooLogo: b.useOdooLogo === true,
    ...(b.discounts ? { discountPresets: pcts } : {}),
  };
}

async function readFileSettings(client: Caller): Promise<SharedSettings | null> {
  const file = await findFile(client, await myCompany(client));
  if (!file?.datas) return null;
  try {
    const data = JSON.parse(fromBase64(file.datas)) as { business?: unknown };
    return data.business && typeof data.business === 'object' ? { business: { ...EMPTY_BUSINESS, ...parseBusiness(data.business as object) } } : null;
  } catch {
    return null;
  }
}

/**
 * What is saved on the company, or null when nothing has been saved there yet (or the file can't be read).
 * With the add-on, its real fields come first and the old file only fills what they leave empty.
 */
export async function readSettings(client: Caller): Promise<SharedSettings | null> {
  const real = await readAddonBusiness(client);
  const file = await readFileSettings(client);
  if (!real) return file;
  return { business: mergeBusiness(real, file?.business ?? null) };
}

async function writeFile(client: Caller, st: SharedSettings): Promise<void> {
  const company = await myCompany(client);
  const datas = toBase64(JSON.stringify({ version: 1, business: st.business }));
  const file = await findFile(client, company);
  if (file) await client.call('ir.attachment', 'write', [[file.id], { datas }]);
  else await client.call('ir.attachment', 'create', [{ name: SETTINGS_FILE, type: 'binary', datas, res_model: 'res.company', res_id: company, mimetype: 'application/json' }]);
}

/**
 * Saves the settings on the company. With the add-on, through its save call (the owner need not be an Odoo
 * administrator), and the old file is kept in step so a phone on an older app still sees it. If the add-on
 * refuses, the file is still written and the refusal is passed on.
 */
export async function writeSettings(client: Caller, st: SharedSettings): Promise<void> {
  if (!addonHas('owner_settings')) return writeFile(client, st);
  try {
    await client.call('res.company', 'fs_crew_save_business', [toAddonValues(st.business)]);
  } catch (e) {
    await writeFile(client, st).catch(() => undefined);
    throw e;
  }
  await writeFile(client, st).catch(() => undefined);
}

/** The company's name and phone, for a phone that has nothing typed in yet. */
export async function companyDetails(client: Caller): Promise<{ name: string; phone: string }> {
  const [c] = (await client.call('res.company', 'read', [[await myCompany(client)]], { fields: ['name', 'phone'] })) as { name?: unknown; phone?: unknown }[];
  return { name: typeof c?.name === 'string' ? c.name : '', phone: typeof c?.phone === 'string' ? c.phone : '' };
}

/** Whether two sets of details are the same. */
export const sameBusiness = (a: Business, b: Business) => ([...Object.keys(EMPTY_BUSINESS), 'textConfirm', 'discounts', 'planHeading', 'paymentsHeading', 'customerTypes', 'useOdooLogo'] as (keyof Business)[]).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));

/**
 * The terms-and-conditions line for a new quotation: the company's terms
 * text, or the link to its terms page. Odoo's own Default Terms &
 * Conditions can stay on: the app writes an empty note on every document it
 * makes and adds these only when the Terms switch on the ticket is on.
 * Empty when the company has none or Odoo won't say.
 */
export async function termsNote(client: Caller): Promise<string> {
  try {
    const [c] = (await client.call('res.company', 'read', [[await myCompany(client)]], { fields: ['terms_type', 'invoice_terms'] })) as { terms_type?: unknown; invoice_terms?: unknown }[];
    if (c?.terms_type === 'html') {
      let base = client.session.url;
      try {
        const set = await client.call('ir.config_parameter', 'get_param', ['web.base.url']);
        if (typeof set === 'string' && set.trim()) base = set.trim();
      } catch {
        // Not allowed to read it: the address the app signs in to is the next best.
      }
      return `Terms & Conditions: ${base.replace(/\/+$/, '')}/terms`;
    }
    const text = typeof c?.invoice_terms === 'string' ? c.invoice_terms.trim() : '';
    return text;
  } catch {
    return '';
  }
}
