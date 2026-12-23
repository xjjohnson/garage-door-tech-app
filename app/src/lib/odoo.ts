/**
 * Talking to the business's Odoo: signing in, reading the jobs assigned to a
 * tech, and (for whoever dispatches) assigning jobs to techs. Uses Odoo's
 * JSON-RPC endpoint (/jsonrpc), which every Odoo since 8 has, with the user's
 * password or an API key (Odoo 14+: Preferences > Account Security > New API
 * key). Jobs are Field Service tasks when the Field Service app is installed,
 * otherwise ordinary Project tasks. Kept free of React; the network call is
 * passed in, so tests use a fake server.
 */
import { vehicleVals } from './odooVehicle';
import { noteCall } from './noteCall';
import { keyPaused, noteKeyAccepted, noteKeyRejected, PAUSED_MESSAGE, WRONG_KEY } from './keyHealth';
import { addressParts } from './geocode';
import type { CustomerFields } from './customers';
import type { OdooPartner } from './customerSync';
import { flakyDrop, oldRouteForced, pretendOffline, SLOW_MS, weakSignal } from './devFlags';
import { toJson2 } from './odooArgs';
import { log } from './log';
import { fillRegion, regionVals } from './odooRegion';
import { Appointment } from './schedule';

export const ODOO_STORAGE_KEY = 'odoo/v1';

export interface OdooLogin {
  /** "https://acme.odoo.com" or a self-hosted address. */
  url: string;
  db: string;
  login: string;
}

export interface OdooSession extends OdooLogin {
  uid: number;
  name: string;
  /**
   * Where jobs live: `oca` is the community Field Service app (fsm.order),
   * `task` is Project tasks (with or without Enterprise Field Service), and
   * `none` means neither app is installed yet.
   */
  kind: 'oca' | 'task' | 'none';
  /** Who "me" is when assigning: the user id for tasks, the Field Service worker id for OCA orders (0 if this user isn't a worker). */
  me: number;
  /** True when Enterprise Field Service is installed (project.task has is_fsm). */
  fsm: boolean;
  /** How tasks name their assignees: `user_ids` (Odoo 16+) or `user_id` (older). Unused for OCA orders. */
  assignField: 'user_ids' | 'user_id';
  /** Optional fields this Odoo has on its jobs, so reads never ask for one that isn't there. */
  fields: string[];
  /** OCA only: whether fsm.stage has is_closed, to leave finished orders out. */
  closedStage?: boolean;
  /** Which other Odoo apps this user can reach, so the app only offers syncs that will work. */
  apps: OdooApps;
  /** Optional fields product.product has here (sale_ok, default_code). */
  productFields: string[];
  /** Which Odoo route this sign-in uses: `json2` (Odoo 19+, API key) or the older `jsonrpc` (a password, or an older Odoo). Chosen at sign-in, for this session only. */
  route?: Route;
}

export type Route = 'json2' | 'jsonrpc';

export interface OdooApps {
  /** Products (product.product), from Sales, Invoicing or Inventory. */
  products: boolean;
  /** Quotations and sales orders (sale.order). */
  sales: boolean;
  /** Invoices (account.move). */
  invoicing: boolean;
}

export const NO_APPS: OdooApps = { products: false, sales: false, invoicing: false };

/** "Field Service, Sales, Invoicing, Products": what the app found, for the Team screen. */
export function appsFound(s: Pick<OdooSession, 'kind' | 'fsm' | 'apps'>): string[] {
  return [
    ...(s.kind === 'oca' || s.fsm ? ['Field Service'] : s.kind === 'task' ? ['Project'] : []),
    ...(s.apps.sales ? ['Sales'] : []),
    ...(s.apps.invoicing ? ['Invoicing'] : []),
    ...(s.apps.products ? ['Products'] : []),
  ];
}

/** A product as the price sheet sees it. */
export interface OdooProduct {
  id: number;
  name: string;
  /** Internal reference, if any. */
  code: string;
  /** Sales price in cents. */
  cents: number;
}

export type Fetch = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export class OdooError extends Error {
  constructor(
    message: string,
    readonly kind: 'network' | 'login' | 'server',
  ) {
    super(message);
  }
}

/** Tidies what the tech typed: adds https://, drops a trailing slash and /web or /odoo paths. */
export function cleanUrl(url: string): string {
  let u = url.trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  u = u.replace(/[?#].*$/, '').replace(/\/+(web|odoo)(\/.*)?$/i, '').replace(/\/+$/, '');
  return u;
}

/** True for plain http:// to an address outside this phone's own network: a public host must use https. */
export function insecurePublicHost(url: string): boolean {
  const m = url.match(/^http:\/\/([^/:]+)/i);
  if (!m) return false;
  const h = m[1].toLowerCase();
  if (h === 'localhost' || /\.(local|lan|internal|home|localdomain)$/.test(h) || !h.includes('.')) return false;
  const ip = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!ip) return true;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return !(a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254));
}

/** The database name an odoo.com address usually uses: "acme" for acme.odoo.com. */
export function guessDb(url: string): string {
  const m = cleanUrl(url).match(/^https?:\/\/([^./]+)\.odoo\.com$/i);
  return m ? m[1] : '';
}

let rpcId = 0;

/** What a call was, for the log: "sale.order.create" or "sign in". Never what was sent. */
function callName(service: string, method: string, args: unknown[]): string {
  if (service === 'object' && typeof args[3] === 'string' && typeof args[4] === 'string') return `${args[3]}.${args[4]}`;
  if (service === 'common' && method === 'authenticate') return 'sign in';
  return `${service}.${method}`;
}

async function rpc(fetchFn: Fetch, url: string, service: string, method: string, args: unknown[]): Promise<unknown> {
  const name = callName(service, method, args);
  const started = Date.now();
  try {
    const result = await rpcOnce(fetchFn, url, service, method, args);
    log.info('odoo', `${name} ok ${Date.now() - started} ms`);
    return result;
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    if (/(doesn.t|does not) exist/i.test(text) && !/database/i.test(text)) {
      // An Odoo app that isn't installed is a plain note, not a failure.
      log.info('odoo', `${name}: that Odoo app is not installed here`);
      throw e;
    }
    log.warn('odoo', `${name} failed after ${Date.now() - started} ms: ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
}

/** The Developer screen's test switches: pretend offline, slow and dropped calls. Throws to look like a lost connection. */
async function devGate() {
  if (pretendOffline()) throw new Error('Pretend offline is on (Developer screen).');
  if (weakSignal() === 'slow') await new Promise((r) => setTimeout(r, SLOW_MS));
  if (flakyDrop()) throw new Error('Weak signal test: this call was dropped (Developer screen).');
}

/** Sent back by a /json/2 call that Odoo refused before running anything (HTTP 422): the caller sends that one call the old way. */
export const RETRY_OLD_WAY = Symbol('retry-old-way');

/**
 * One call on Odoo's /json/2 route: POST /json/2/<model>/<method>, the API key
 * as a bearer token, named arguments in the body. Answers are plain JSON, and
 * errors are HTTP 4xx/5xx with a JSON body. Never retried: a timeout or a 5xx
 * may mean the call already ran.
 */
async function json2Once(fetchFn: Fetch, url: string, db: string, key: string, path: string, body: Record<string, unknown>): Promise<unknown | typeof RETRY_OLD_WAY> {
  let res;
  try {
    await devGate();
    res = await fetchFn(`${url}/json/2/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `bearer ${key}`, 'X-Odoo-Database': db, 'User-Agent': 'Johnsons' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new OdooError("Couldn't reach Odoo. Check the address and the phone's internet.", 'network');
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    if (res.ok) throw new OdooError("That address doesn't look like an Odoo server.", 'network');
    throw new OdooError(`Odoo answered with an error (${res.status}). Check the address.`, 'network');
  }
  if (res.ok) return data;
  if (res.status === 401) throw new OdooError(WRONG_KEY, 'login');
  if (res.status === 422) return RETRY_OLD_WAY;
  const e = (data ?? {}) as { name?: string; message?: string };
  let msg = e.message || `Odoo answered with an error (${res.status}).`;
  // Unknown model or method: keep the wording the app looks for when an Odoo app isn't installed.
  if (res.status === 404 && !/(doesn.t|does not) exist/i.test(msg)) msg = `Object ${path.split('/')[0]} doesn't exist`;
  if (/database .* does not exist/i.test(msg)) throw new OdooError("That database name isn't on this Odoo.", 'login');
  if (res.status >= 500 && !e.message) throw new OdooError(`Odoo answered with an error (${res.status}). Check the address.`, 'network');
  throw new OdooError(msg, 'server');
}

async function rpcOnce(fetchFn: Fetch, url: string, service: string, method: string, args: unknown[]): Promise<unknown> {
  let res;
  try {
    await devGate();
    res = await fetchFn(`${url}/jsonrpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { service, method, args }, id: ++rpcId }),
    });
  } catch {
    throw new OdooError("Couldn't reach Odoo. Check the address and the phone's internet.", 'network');
  }
  if (!res.ok) throw new OdooError(`Odoo answered with an error (${res.status}). Check the address.`, 'network');
  let data: { result?: unknown; error?: { message?: string; data?: { message?: string; name?: string } } };
  try {
    data = (await res.json()) as typeof data;
  } catch {
    throw new OdooError("That address doesn't look like an Odoo server.", 'network');
  }
  if (data.error) {
    const msg = data.error.data?.message || data.error.message || 'Odoo error';
    if (/AccessDenied|Access Denied/i.test(`${data.error.data?.name} ${msg}`)) throw new OdooError(WRONG_KEY, 'login');
    if (/database .* does not exist|KeyError/i.test(msg)) throw new OdooError("That database name isn't on this Odoo.", 'login');
    throw new OdooError(msg, 'server');
  }
  return data.result;
}

const missingModel = (e: unknown, model: string) => e instanceof OdooError && new RegExp(`${model.replace('.', '\\.')}.*(doesn.t|does not) exist`, 'i').test(e.message);

/** Odoo wants datetimes as "2026-11-12 14:00:00" in UTC. */
export function toOdooTime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

const TASK_OPTIONAL = ['planned_date_begin', 'date_deadline', 'description', 'partner_phone', 'fsm_done'];
const PARTNER_OPTIONAL = ['customer_rank', 'mobile', 'partner_latitude', 'partner_longitude'];
const PRODUCT_OPTIONAL = ['sale_ok', 'default_code', 'categ_id', 'type', 'description_sale', 'display_name'];
const ORDER_OPTIONAL = ['scheduled_date_start', 'date_start', 'description', 'todo', 'stage_id', 'date_end', 'scheduled_duration', 'template_id', 'type', 'category_ids', 'request_early', 'request_late', 'vehicle_id', 'sequence', 'dayroute_id', 'resolution'];

/** Waits (ms) before each retry of a read that lost the signal. Tests set it to no wait. */
export const readRetry: { waits: number[] } = { waits: [400, 1200] };

const READ_METHODS = new Set(['search_read', 'read', 'search', 'search_count', 'fields_get', 'name_search', 'default_get']);

export class OdooClient {
  constructor(
    private readonly fetchFn: Fetch,
    readonly session: OdooSession,
    private readonly secret: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Calls Odoo refused on /json/2 (422) once: later calls of the same kind go straight the old way, so Odoo's log fills with one refusal, not one per call. */
  private readonly refused = new Set<string>();

  /** The Odoo server's version text (like "19.0"), asked without signing in; null when it can't say. */
  async serverVersion(): Promise<string | null> {
    try {
      const v = (await rpc(this.fetchFn, this.session.url, 'common', 'version', [])) as { server_version?: unknown } | null;
      return typeof v?.server_version === 'string' ? v.server_version : null;
    } catch {
      return null;
    }
  }

  /** Signs in and works out which kind of jobs this Odoo has. */
  static async signIn(fetchFn: Fetch, login: OdooLogin, secret: string, now: () => number = Date.now): Promise<OdooClient> {
    const url = cleanUrl(login.url);
    if (!url || !login.db.trim() || !login.login.trim() || !secret) throw new OdooError('Fill in the address, database, email and password or API key.', 'login');
    if (insecurePublicHost(url)) throw new OdooError('That address starts with http://. Use https:// so your key is not sent in the open.', 'login');
    const db = login.db.trim();
    const email = login.login.trim();
    // Odoo 19+ takes an API key on /json/2 with no separate sign-in. A password, an older Odoo, or any trouble on that route means the older /jsonrpc sign-in, for this session.
    let route: Route = 'jsonrpc';
    let uid: unknown = null;
    if (!oldRouteForced()) {
      try {
        const ctx = await json2Once(fetchFn, url, db, secret, 'res.users/context_get', {});
        if (ctx && ctx !== RETRY_OLD_WAY && typeof ctx === 'object' && !Array.isArray(ctx)) {
          const known = (ctx as { uid?: unknown }).uid;
          const found = typeof known === 'number' ? known : ((await json2Once(fetchFn, url, db, secret, 'res.users/search_read', { domain: [['login', '=ilike', email]], fields: ['id'], limit: 1 })) as { id?: number }[] | typeof RETRY_OLD_WAY);
          const id = typeof found === 'number' ? found : Array.isArray(found) ? found[0]?.id : undefined;
          if (typeof id === 'number' && id > 0) {
            route = 'json2';
            uid = id;
          }
        }
      } catch {
        // Not usable here: fall through to the older sign-in, which gives the real error if the key is wrong.
      }
    }
    if (route === 'jsonrpc') uid = await rpc(fetchFn, url, 'common', 'authenticate', [db, email, secret, {}]);
    if (typeof uid !== 'number' || uid <= 0) throw new OdooError(WRONG_KEY, 'login');
    const base = { url, db, login: email, uid, route };
    const blank: OdooSession = { ...base, name: '', kind: 'none', me: uid, fsm: false, assignField: 'user_ids', fields: [], apps: NO_APPS, productFields: [] };
    const probe = new OdooClient(fetchFn, blank, secret, now);
    const me = (await probe.call('res.users', 'read', [[uid]], { fields: ['name', 'partner_id'] })) as { name?: string; partner_id?: unknown }[];
    const name = me[0]?.name ?? login.login;
    const fieldsOf = async (model: string) => {
      try {
        return (await probe.call(model, 'fields_get', [], { attributes: ['type'] })) as Record<string, unknown>;
      } catch (e) {
        if (missingModel(e, model)) return null;
        throw e;
      }
    };
    // The other apps are optional: a model that's missing, or that this user can't read, just isn't offered.
    const maybe = (model: string) => fieldsOf(model).catch(() => null);
    const [product, sale, move] = await Promise.all([maybe('product.product'), maybe('sale.order'), maybe('account.move')]);
    const apps: OdooApps = { products: !!product, sales: !!sale, invoicing: !!move };
    const productFields = product ? PRODUCT_OPTIONAL.filter((f) => f in product) : [];
    const make = (s: Partial<OdooSession>) => new OdooClient(fetchFn, { ...blank, name, apps, productFields, ...s }, secret, now);

    // The community (OCA) Field Service app keeps jobs as fsm.order, given to workers (fsm.person).
    const order = await fieldsOf('fsm.order');
    if (order) {
      // A worker is a contact; the user's own contact is the worker when "Is a FS Worker" is ticked on it.
      const partnerId = Array.isArray(me[0]?.partner_id) ? (me[0]!.partner_id as number[])[0] : 0;
      // A user outside Field Service (a warehouse or office user) may not read workers: they just have no worker link.
      const people = partnerId ? ((await probe.call('fsm.person', 'search_read', [[['partner_id', '=', partnerId]]], { fields: ['name'], limit: 1 }).catch((e: unknown) => { if (/not allowed to access|access\s?denied|AccessError/i.test(e instanceof Error ? e.message : String(e))) return []; throw e; })) as { id: number }[]) : [];
      const stage = await fieldsOf('fsm.stage');
      return make({ kind: 'oca', me: people[0]?.id ?? 0, fields: ORDER_OPTIONAL.filter((f) => f in order), closedStage: !!stage && 'is_closed' in stage });
    }
    const task = await fieldsOf('project.task');
    if (!task) return make({ kind: 'none' });
    return make({ kind: 'task', fsm: 'is_fsm' in task, assignField: 'user_ids' in task ? 'user_ids' : 'user_id', fields: TASK_OPTIONAL.filter((f) => f in task) });
  }

  call(model: string, method: string, args: unknown[], kwargs: Record<string, unknown> = {}): Promise<unknown> {
    const s = this.session;
    const started = Date.now();
    let route: Route = 'jsonrpc';
    const done = (ok: boolean) => noteCall({ t: started, model, method, ms: Date.now() - started, ok, route });
    // After the key was refused twice in a row, nothing more goes to Odoo until a fresh sign-in; the queues keep their items.
    if (keyPaused()) return Promise.reject(new OdooError(PAUSED_MESSAGE, 'login'));
    const j = s.route === 'json2' && !oldRouteForced() && !this.refused.has(`${model}.${method}`) ? toJson2(model, method, args, kwargs) : null;
    const send = async (): Promise<unknown> => {
      if (j) {
        const name = `${model}.${method}`;
        let r: unknown | typeof RETRY_OLD_WAY;
        try {
          r = await json2Once(this.fetchFn, s.url, s.db, this.secret, j.path, j.body);
        } catch (e) {
          log.warn('odoo', `${name} (json/2) failed: ${e instanceof Error ? e.message : String(e)}`);
          throw e;
        }
        if (r !== RETRY_OLD_WAY) {
          route = 'json2';
          log.info('odoo', `${name} ok (json/2)`);
          return j.unwrapCreate && Array.isArray(r) ? r[0] : r;
        }
        this.refused.add(name);
        log.info('odoo', `${name}: Odoo refused the json/2 arguments, sending this call the old way`);
      }
      return rpc(this.fetchFn, s.url, 'object', 'execute_kw', [s.db, s.uid, this.secret, model, method, args, kwargs]);
    };
    // A read that lost the signal, or got a web page instead of Odoo's answer (a captive Wi-Fi page), is asked again
    // after a short wait, up to twice; a write never is (it may have gone through).
    const readOnly = READ_METHODS.has(method);
    const attempt = async (): Promise<unknown> => {
      for (let n = 0; ; n++) {
        try {
          return await send();
        } catch (e) {
          const wait = readRetry.waits[n];
          if (!readOnly || wait === undefined || pretendOffline() || !(e instanceof OdooError) || e.kind !== 'network') throw e;
          if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        }
      }
    };
    return attempt().then(
      (r) => {
        done(true);
        noteKeyAccepted();
        return r;
      },
      (e) => {
        done(false);
        if (e instanceof OdooError && e.kind === 'login' && e.message === WRONG_KEY) noteKeyRejected();
        else if (e instanceof OdooError && e.kind === 'server') noteKeyAccepted();
        throw e;
      },
    );
  }

  private has(f: string) {
    return this.session.fields.includes(f);
  }

  private productQuery(): { domain: unknown[]; fields: string[] } {
    const pf = this.session.productFields;
    return { domain: pf.includes('sale_ok') ? [['sale_ok', '=', true]] : [], fields: ['name', 'lst_price', ...(pf.includes('default_code') ? ['default_code'] : [])] };
  }

  /** Products that can be sold, by name or internal reference; all of them (up to the limit) for an empty search. */
  async products(search = '', limit = 50): Promise<OdooProduct[]> {
    if (!this.session.apps.products) return [];
    const q = search.trim();
    const { domain, fields } = this.productQuery();
    const match = q ? (fields.includes('default_code') ? ['|', ['name', 'ilike', q], ['default_code', 'ilike', q]] : [['name', 'ilike', q]]) : [];
    const rows = (await this.call('product.product', 'search_read', [[...domain, ...match]], { fields, limit, order: 'name asc' })) as Record<string, unknown>[];
    return rows.map(toProduct);
  }

  /** Every product that can be sold, for importing the price list (up to 2000). */
  async allProducts(): Promise<OdooProduct[]> {
    if (!this.session.apps.products) return [];
    const { domain, fields } = this.productQuery();
    const rows = (await this.call('product.product', 'search_read', [domain], { fields, limit: 2000, order: 'name asc' })) as Record<string, unknown>[];
    return rows.map(toProduct);
  }

  private partnerFieldsCache: Promise<string[]> | null = null;

  /** Optional res.partner fields this Odoo has (mobile went away in Odoo 19; customer_rank comes with Sales or Invoicing). */
  private partnerFields(): Promise<string[]> {
    if (!this.partnerFieldsCache) {
      this.partnerFieldsCache = (this.call('res.partner', 'fields_get', [], { attributes: ['type'] }) as Promise<Record<string, unknown>>).then((f) => PARTNER_OPTIONAL.filter((x) => x in f));
      this.partnerFieldsCache.catch(() => {
        this.partnerFieldsCache = null;
      });
    }
    return this.partnerFieldsCache;
  }

  /**
   * What to read about a job's contact. Odoo 19 dropped `mobile` from
   * contacts (and so from Field Service locations, which are contacts), so
   * it's only asked for where it exists.
   */
  private async contactFields(): Promise<string[]> {
    const pf = await this.partnerFields();
    return ['name', 'phone', ...(pf.includes('mobile') ? ['mobile'] : []), 'street', 'city', 'zip'];
  }

  /** The business's customers (contacts marked as customers once Sales or Invoicing is installed), up to 5000. */
  async partners(): Promise<OdooPartner[]> {
    const pf = await this.partnerFields();
    const domain = pf.includes('customer_rank') ? [['customer_rank', '>', 0]] : [['partner_share', '=', true], ['is_company', '=', false]];
    const fields = ['name', 'phone', 'email', 'street', 'street2', 'city', 'zip', 'comment', 'write_date', ...pf.filter((f) => f === 'mobile')];
    const rows = (await this.call('res.partner', 'search_read', [domain], { fields, limit: 5000, order: 'id asc' })) as Record<string, unknown>[];
    return rows.map(toPartner);
  }

  /** Makes a contact in Odoo for a customer from the phone, marked as a customer. Returns its id. */
  async createPartner(f: CustomerFields): Promise<number> {
    const pf = await this.partnerFields();
    const vals: Record<string, unknown> = { name: f.name, phone: f.phone || false, email: f.email || false, ...filled(addressVals(f.address)), ...(await regionVals(this, f.address)), comment: f.notes ? escapeHtml(f.notes) : false };
    if (pf.includes('customer_rank')) vals.customer_rank = 1;
    return (await this.call('res.partner', 'create', [vals])) as number;
  }

  /** Sends a customer's changed name, phone, email, address or notes to Odoo. */
  async writePartner(id: number, f: Partial<CustomerFields>): Promise<unknown> {
    const vals: Record<string, unknown> = {};
    for (const k of ['name', 'phone', 'email'] as const) if (f[k] !== undefined) vals[k] = f[k] || false;
    if (f.address !== undefined) Object.assign(vals, addressVals(f.address));
    if (f.notes !== undefined) vals.comment = f.notes ? escapeHtml(f.notes) : false;
    const done = await this.call('res.partner', 'write', [[id], vals]);
    if (f.address) await fillRegion(this, 'res.partner', [id], f.address);
    return done;
  }

  /** Marking done works with either Field Service app. */
  get canMarkDone(): boolean {
    return this.session.kind === 'oca' || this.session.fsm;
  }

  private open(): unknown[] {
    const s = this.session;
    if (s.kind === 'oca') return s.closedStage ? [['stage_id.is_closed', '=', false]] : [];
    return [...(s.fsm ? [['is_fsm', '=', true]] : []), ...(this.has('fsm_done') ? [['fsm_done', '=', false]] : []), ['active', '=', true]];
  }

  private assignedTo(id: number | false): unknown[] {
    const s = this.session;
    if (s.kind === 'oca') return ['person_id', '=', id];
    if (id === false) return [s.assignField, '=', false];
    return s.assignField === 'user_ids' ? ['user_ids', 'in', [id]] : ['user_id', '=', id];
  }

  private readJobs(who: number | false): Promise<OdooTask[]> {
    return this.readWhere([this.assignedTo(who), ...this.open()]);
  }

  /**
   * A job's place with no street of its own gets the house address of its
   * owner: the owner's delivery address (what property managers keep their
   * houses as), else the owner's own address. Fills street, city and zip in
   * place. A failed lookup leaves the place as it was.
   */
  private async fillHouseAddresses(locs: Record<string, unknown>[]): Promise<void> {
    const bare = locs.filter((l) => !str(l.street) && Array.isArray(l.owner_id));
    if (bare.length === 0) return;
    const ownerIds = [...new Set(bare.map((l) => (l.owner_id as number[])[0]))];
    try {
      const fields = ['street', 'city', 'zip', 'type', 'parent_id'];
      const kids = (await this.call('res.partner', 'search_read', [[['parent_id', 'in', ownerIds], ['type', '=', 'delivery']]], { fields, limit: 200 })) as Record<string, unknown>[];
      const owners = (await this.call('res.partner', 'read', [ownerIds], { fields: ['street', 'city', 'zip'] })) as Record<string, unknown>[];
      for (const l of bare) {
        const oid = (l.owner_id as number[])[0];
        const house = kids.find((k) => Array.isArray(k.parent_id) && k.parent_id[0] === oid && str(k.street)) ?? owners.find((o) => o.id === oid && str(o.street));
        if (house) Object.assign(l, { street: house.street, city: house.city, zip: house.zip });
      }
    } catch {
      // Keep going without the fallback: the job still shows, just without an address.
    }
  }

  private async readWhere(domain: unknown[], opts: { newest?: boolean; limit?: number; offset?: number } = {}): Promise<OdooTask[]> {
    const s = this.session;
    if (s.kind === 'none') return [];
    const dir = opts.newest ? 'desc' : 'asc';
    const page = { limit: opts.limit ?? 200, ...(opts.offset ? { offset: opts.offset } : {}) };
    if (s.kind === 'oca') {
      const fields = ['name', 'location_id', 'person_id', ...s.fields];
      const order = this.has('scheduled_date_start') ? `scheduled_date_start ${dir}, id ${dir}` : `id ${dir}`;
      const rows = (await this.call('fsm.order', 'search_read', [domain], { fields, ...page, order })) as Record<string, unknown>[];
      const locIds = [...new Set(rows.map((r) => (Array.isArray(r.location_id) ? (r.location_id[0] as number) : 0)).filter(Boolean))];
      const locs = locIds.length ? ((await this.call('fsm.location', 'read', [locIds], { fields: [...(await this.contactFields()), 'owner_id'] })) as Record<string, unknown>[]) : [];
      await this.fillHouseAddresses(locs);
      return rows.map((r) => orderToTask(r, locs));
    }
    const fields = ['name', 'partner_id', 'stage_id', s.assignField, ...s.fields];
    const order = this.has('planned_date_begin') ? `planned_date_begin ${dir}, id ${dir}` : this.has('date_deadline') ? `date_deadline ${dir}, id ${dir}` : `id ${dir}`;
    const rows = (await this.call('project.task', 'search_read', [domain], { fields, ...page, order })) as Record<string, unknown>[];
    const partnerIds = [...new Set(rows.map((r) => (Array.isArray(r.partner_id) ? (r.partner_id[0] as number) : 0)).filter(Boolean))];
    const partners = partnerIds.length
      ? ((await this.call('res.partner', 'read', [partnerIds], { fields: await this.contactFields() })) as Record<string, unknown>[])
      : [];
    return rows.map((r) => toTask(r, partners, s.assignField));
  }

  /** Open jobs assigned to this tech (or to another tech, for dispatch). */
  myTasks(who = this.session.me): Promise<OdooTask[]> {
    if (!who) return Promise.resolve([]);
    return this.readJobs(who);
  }

  /**
   * Every job in Odoo, whoever has it, for the Jobs tab: open, done or all,
   * latest planned first, matching a search on its reference, place or notes.
   */
  listJobs(filter: 'open' | 'done' | 'all' | 'upcoming', search = '', offset = 0, limit = 40, after?: number): Promise<OdooTask[]> {
    const s = this.session;
    if (s.kind === 'none') return Promise.resolve([]);
    const d: unknown[] = [];
    if (filter === 'open') d.push(...this.open());
    // Upcoming: open jobs planned to start from `after` on, soonest first (the visits a repeating plan makes ahead of time).
    if (filter === 'upcoming') {
      const f = this.startField;
      if (!f || after === undefined) return Promise.resolve([]);
      d.push(...this.open(), [f, '>=', toOdooTime(after)]);
    }
    if (filter === 'done') {
      if (s.kind === 'oca') d.push(...(s.closedStage ? [['stage_id.is_closed', '=', true]] : []));
      else d.push(...(s.fsm ? [['is_fsm', '=', true]] : []), this.has('fsm_done') ? ['fsm_done', '=', true] : ['stage_id.fold', '=', true]);
    }
    if (filter === 'all' && s.kind === 'task' && s.fsm) d.push(['is_fsm', '=', true]);
    const q = search.trim();
    if (q) {
      if (s.kind === 'oca') d.push('|', '|', ['name', 'ilike', q], ['location_id', 'ilike', q], ['description', 'ilike', q]);
      else d.push('|', ['name', 'ilike', q], ['partner_id', 'ilike', q]);
    }
    return this.readWhere(d, { newest: filter !== 'upcoming', limit, offset });
  }

  /**
   * A customer's jobs in Odoo, newest first: Field Service orders at a
   * location they own or are (a property manager's houses included), or tasks
   * for them or a contact under them.
   */
  customerJobs(partnerId: number, limit = 20): Promise<OdooTask[]> {
    const s = this.session;
    if (s.kind === 'none' || !partnerId) return Promise.resolve([]);
    const d: unknown[] =
      s.kind === 'oca'
        ? ['|', ['location_id.owner_id', 'child_of', partnerId], ['location_id.partner_id', 'child_of', partnerId]]
        : [...(s.fsm ? [['is_fsm', '=', true]] : []), ['partner_id', 'child_of', partnerId]];
    return this.readWhere(d, { newest: true, limit });
  }

  /** Open jobs nobody is assigned to. */
  unassignedTasks(): Promise<OdooTask[]> {
    return this.readJobs(false);
  }

  /** The people who can be given jobs: Field Service workers, or internal users, by name. */
  async techs(): Promise<OdooUser[]> {
    const s = this.session;
    if (s.kind === 'none') return [];
    if (s.kind === 'oca') {
      const rows = (await this.call('fsm.person', 'search_read', [[['active', '=', true]]], { fields: ['name', 'email'], order: 'name asc', limit: 100 })) as Record<string, unknown>[];
      return rows.map((r) => ({ id: r.id as number, name: str(r.name), login: str(r.email) }));
    }
    const rows = (await this.call('res.users', 'search_read', [[['share', '=', false], ['active', '=', true]]], { fields: ['name', 'login'], order: 'name asc', limit: 100 })) as Record<string, unknown>[];
    return rows.map((r) => ({ id: r.id as number, name: str(r.name), login: str(r.login) }));
  }

  /** Gives a job to a tech (replacing whoever had it). */
  async assign(taskId: number, techId: number): Promise<unknown> {
    const s = this.session;
    if (s.kind === 'oca') return this.call('fsm.order', 'write', [[taskId], { person_id: techId, ...(await vehicleVals(this, techId)) }]);
    const value = s.assignField === 'user_ids' ? [[6, 0, [techId]]] : techId;
    return this.call('project.task', 'write', [[taskId], { [s.assignField]: value }]);
  }

  /** Takes the worker off a job, so it goes back to Not assigned. Its time stays. */
  unassign(taskId: number): Promise<unknown> {
    const s = this.session;
    if (s.kind === 'oca') return this.call('fsm.order', 'write', [[taskId], { person_id: false }]);
    const value = s.assignField === 'user_ids' ? [[6, 0, []]] : false;
    return this.call('project.task', 'write', [[taskId], { [s.assignField]: value }]);
  }

  /** The field that holds a job's planned start, if this Odoo has one. */
  private get startField(): string | undefined {
    const s = this.session;
    if (s.kind === 'oca') return this.has('scheduled_date_start') ? 'scheduled_date_start' : undefined;
    if (s.kind === 'task') return this.has('planned_date_begin') ? 'planned_date_begin' : undefined;
    return undefined;
  }

  /** Whether a job's planned start can be set from the phone. */
  get canSchedule(): boolean {
    return !!this.startField;
  }

  /** Open jobs given to anyone and planned to start between two times (ms), for the dispatch board. */
  jobsBetween(from: number, to: number): Promise<OdooTask[]> {
    const f = this.startField;
    if (!f) return Promise.resolve([]);
    const s = this.session;
    const given = s.kind === 'oca' ? ['person_id', '!=', false] : [s.assignField, '!=', false];
    return this.readWhere([given, [f, '>=', toOdooTime(from)], [f, '<', toOdooTime(to)], ...this.open()]);
  }

  /** Open jobs that have a tech but no planned start: the dispatcher still has to pick a time. */
  jobsWithoutTime(): Promise<OdooTask[]> {
    const f = this.startField;
    if (!f) return Promise.resolve([]);
    const s = this.session;
    const given = s.kind === 'oca' ? ['person_id', '!=', false] : [s.assignField, '!=', false];
    return this.readWhere([given, [f, '=', false], ...this.open()]);
  }

  /** Open jobs with no planned start at all (with or without a tech): they still have to be booked. */
  jobsWithoutDate(): Promise<OdooTask[]> {
    const f = this.startField;
    if (!f) return Promise.resolve([]);
    return this.readWhere([[f, '=', false], ...this.open()]);
  }

  /** Open jobs planned from `from` up to `to`, with or without a tech, soonest first. */
  jobsPlannedBetween(from: number, to: number): Promise<OdooTask[]> {
    const f = this.startField;
    if (!f) return Promise.resolve([]);
    return this.readWhere([[f, '>=', toOdooTime(from)], [f, '<', toOdooTime(to)], ...this.open()]).then((l) => l.sort((a, b) => (a.start ?? 0) - (b.start ?? 0)));
  }

  /** Gives a job to a tech and, when a time is given and this Odoo has the field, sets when it starts. */
  scheduleJob(taskId: number, techId: number, start?: number): Promise<unknown> {
    const s = this.session;
    const f = this.startField;
    const when = start !== undefined && f ? { [f]: toOdooTime(start) } : {};
    if (s.kind === 'oca') return this.call('fsm.order', 'write', [[taskId], { person_id: techId, ...when }]);
    const value = s.assignField === 'user_ids' ? [[6, 0, [techId]]] : techId;
    return this.call('project.task', 'write', [[taskId], { [s.assignField]: value, ...when }]);
  }

  private dispatchCache: Promise<boolean> | null = null;

  /**
   * Whether this user may hand out jobs: a Field Service Dispatcher or
   * Manager (or a Project Manager when jobs are tasks), or an Odoo
   * administrator. Anything that goes wrong asking means no.
   */
  canDispatch(): Promise<boolean> {
    if (!this.dispatchCache) {
      const s = this.session;
      const groups = s.kind === 'oca' ? ['fieldservice.group_fsm_dispatcher', 'fieldservice.group_fsm_manager'] : s.kind === 'task' ? ['project.group_project_manager'] : [];
      this.dispatchCache = (async () => {
        if (s.kind === 'none') return false;
        const all = [...groups, 'base.group_system'];
        for (const g of all) if (await this.inGroup(g)) return true;
        // has_group can be refused over RPC: look at the user's groups instead.
        return this.inGroupsByRecord(all);
      })();
    }
    return this.dispatchCache;
  }

  /**
   * Whether the user holds any of these Odoo groups (xml ids). Asks Odoo
   * directly, and if has_group is refused over RPC, reads the user's own group
   * list instead. Anything that goes wrong asking means no.
   */
  async inAnyGroup(xmlids: string[]): Promise<boolean> {
    for (const g of xmlids) if (await this.inGroup(g)) return true;
    return this.inGroupsByRecord(xmlids);
  }

  private async inGroup(xmlid: string): Promise<boolean> {
    try {
      // Odoo 17 and later call it on the user record.
      return (await this.call('res.users', 'has_group', [[this.session.uid], xmlid])) === true;
    } catch {
      try {
        // Odoo 16 and older ask about the signed-in user.
        return (await this.call('res.users', 'has_group', [xmlid])) === true;
      } catch {
        return false;
      }
    }
  }

  /** Whether the user's own record lists any of these groups (by their xml ids). */
  private async inGroupsByRecord(xmlids: string[]): Promise<boolean> {
    try {
      const names = xmlids.map((x) => x.split('.'));
      const domain = [['model', '=', 'res.groups'], ['module', 'in', [...new Set(names.map((n) => n[0]))]], ['name', 'in', names.map((n) => n[1])]];
      const rows = (await this.call('ir.model.data', 'search_read', [domain], { fields: ['module', 'name', 'res_id'] })) as { module?: string; name?: string; res_id?: number }[];
      const wanted = rows.filter((r) => xmlids.includes(`${r.module}.${r.name}`)).map((r) => r.res_id);
      if (!wanted.length) return false;
      // Odoo 19 calls the field group_ids; older ones groups_id.
      for (const field of ['group_ids', 'groups_id']) {
        try {
          const [me] = (await this.call('res.users', 'read', [[this.session.uid]], { fields: [field] })) as Record<string, unknown>[];
          const ids = Array.isArray(me?.[field]) ? (me[field] as number[]) : [];
          return wanted.some((id) => ids.includes(id as number));
        } catch {
          // Try the other name.
        }
      }
    } catch {
      // Can't tell: no.
    }
    return false;
  }

  private async places(rows: Record<string, unknown>[], make: (r: Record<string, unknown>) => Omit<OdooPlace, 'customer' | 'address' | 'phone' | 'lat' | 'lon' | 'partnerId'>): Promise<OdooPlace[]> {
    const ids = [...new Set(rows.map((r) => (Array.isArray(r.partner_id) ? (r.partner_id[0] as number) : 0)).filter(Boolean))];
    if (!ids.length) return [];
    const pf = await this.partnerFields();
    const geo = pf.includes('partner_latitude') && pf.includes('partner_longitude') ? ['partner_latitude', 'partner_longitude'] : [];
    const partners = (await this.call('res.partner', 'read', [ids], { fields: ['name', 'phone', 'street', 'street2', 'city', 'zip', ...geo] })) as Record<string, unknown>[];
    return rows.flatMap((r) => {
      const pid = Array.isArray(r.partner_id) ? (r.partner_id[0] as number) : 0;
      const p = partners.find((x) => x.id === pid);
      if (!p) return [];
      const lat = typeof p.partner_latitude === 'number' && p.partner_latitude ? p.partner_latitude : undefined;
      const lon = typeof p.partner_longitude === 'number' && p.partner_longitude ? p.partner_longitude : undefined;
      return [{ ...make(r), partnerId: pid, customer: str(p.name), address: toPartner(p).address, phone: str(p.phone), ...(lat !== undefined && lon !== undefined ? { lat, lon } : {}) }];
    });
  }

  /** Quotations not yet confirmed (draft or sent), with where the customer is, for the map. */
  async openQuotes(): Promise<OdooPlace[]> {
    if (!this.session.apps.sales) return [];
    const rows = (await this.call('sale.order', 'search_read', [[['state', 'in', ['draft', 'sent']]]], { fields: ['name', 'partner_id', 'amount_total'], limit: 200, order: 'id desc' })) as Record<string, unknown>[];
    return this.places(rows, (r) => ({ kind: 'quote', id: r.id as number, ref: str(r.name), cents: toCents(r.amount_total) }));
  }

  /** Posted customer invoices with money still owed, with where the customer is, for the map. */
  async owedInvoices(): Promise<OdooPlace[]> {
    if (!this.session.apps.invoicing) return [];
    const domain = [['move_type', '=', 'out_invoice'], ['state', '=', 'posted'], ['payment_state', 'in', ['not_paid', 'partial']]];
    const rows = (await this.call('account.move', 'search_read', [domain], { fields: ['name', 'partner_id', 'amount_residual'], limit: 200, order: 'id desc' })) as Record<string, unknown>[];
    return this.places(rows, (r) => ({ kind: 'owed', id: r.id as number, ref: str(r.name), cents: toCents(r.amount_residual) }));
  }

  /** Marks a job done the way Odoo's own button does. */
  async markDone(taskId: number): Promise<void> {
    const s = this.session;
    if (s.kind === 'oca') {
      // Odoo wants the actual end time filled in before an order can be completed.
      if (this.has('date_end')) await this.call('fsm.order', 'write', [[taskId], { date_end: toOdooTime(this.now()) }]);
      await this.call('fsm.order', 'action_complete', [[taskId]]);
      return;
    }
    if (!s.fsm) throw new OdooError('Marking done needs the Field Service app in Odoo. Close it in Odoo instead.', 'server');
    await this.call('project.task', 'action_fsm_validate', [[taskId]]);
  }
}

export interface OdooUser {
  id: number;
  name: string;
  login: string;
}

/** A customer to show on the map: one with an open quote, or one who owes on an invoice. */
export interface OdooPlace {
  kind: 'quote' | 'owed';
  /** The sale.order or account.move id. */
  id: number;
  /** "S00042" or "INV/2026/00007". */
  ref: string;
  partnerId: number;
  customer: string;
  address: string;
  phone: string;
  /** Quote total, or what's still owed, in cents. */
  cents: number;
  /** Where Odoo has the contact pinned, if it does. */
  lat?: number;
  lon?: number;
}

export interface OdooTask {
  id: number;
  name: string;
  customer: string;
  customerId?: number;
  phone: string;
  address: string;
  /** Planned start, ms, if set. */
  start?: number;
  /** Deadline, ms, if set. */
  deadline?: number;
  stage: string;
  notes: string;
  assignees: number[];
  /** When work actually started on the job (Odoo's Actual Start, which the app fills when the tech taps Arrived), if it has. */
  arrivedAt?: number;
  /** How long it's planned to take, if Odoo says. */
  minutes?: number;
  /** The arrival window in minutes (Odoo's Earliest to Latest Request Date). 0 when Odoo has none; unset when this Odoo has no such fields. */
  windowMinutes?: number;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const toCents = (v: unknown) => (typeof v === 'number' ? Math.round(v * 100) : 0);

const escapeHtml = (t: string) =>
  `<p>${t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p>`;

/** An address typed on the phone as Odoo's street, city and ZIP ("400 Main St, Kyle, TX 78640"). */
export function addressVals(address: string): Record<string, unknown> {
  const a = address.trim();
  if (!a) return { street: false, street2: false, city: false, zip: false };
  const p = addressParts(a);
  return { street: p.street || a, street2: false, city: p.city || false, zip: p.zip || false };
}

/** Only the values that are set, for a new record. */
const filled = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== false));

function toPartner(r: Record<string, unknown>): OdooPartner {
  const street = [str(r.street), str(r.street2)].filter(Boolean).join(' ');
  const address = [street, [str(r.city), str(r.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return {
    id: r.id as number,
    name: str(r.name),
    phone: str(r.phone) || str(r.mobile),
    email: str(r.email),
    address,
    notes: plainText(str(r.comment)),
    changedAt: odooTime(r.write_date) ?? 0,
  };
}

function toProduct(r: Record<string, unknown>): OdooProduct {
  const price = typeof r.lst_price === 'number' ? r.lst_price : 0;
  return { id: r.id as number, name: str(r.name), code: str(r.default_code), cents: Math.max(0, Math.round(price * 100)) };
}

/** Odoo sends datetimes as "2026-11-12 14:00:00" in UTC, and dates as "2026-11-12". */
export function odooTime(v: unknown): number | undefined {
  if (typeof v !== 'string' || !v) return undefined;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return undefined;
  if (m[4] === undefined) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 9).getTime();
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0));
}

/** Odoo notes are HTML; keep the words. */
export function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function toTask(r: Record<string, unknown>, partners: Record<string, unknown>[], assignField: OdooSession['assignField']): OdooTask {
  const pid = Array.isArray(r.partner_id) ? (r.partner_id[0] as number) : undefined;
  const p = partners.find((x) => x.id === pid) ?? {};
  const address = [str(p.street), [str(p.city), str(p.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const a = r[assignField];
  const assignees = Array.isArray(a) ? (assignField === 'user_ids' ? (a as number[]) : [a[0] as number]) : [];
  return {
    id: r.id as number,
    name: str(r.name),
    customer: Array.isArray(r.partner_id) ? str(r.partner_id[1]) : '',
    ...(pid ? { customerId: pid } : {}),
    phone: str(r.partner_phone) || str(p.mobile) || str(p.phone),
    address,
    ...(odooTime(r.planned_date_begin) !== undefined ? { start: odooTime(r.planned_date_begin) } : {}),
    ...(odooTime(r.date_deadline) !== undefined ? { deadline: odooTime(r.date_deadline) } : {}),
    stage: Array.isArray(r.stage_id) ? str(r.stage_id[1]) : '',
    notes: plainText(str(r.description)),
    assignees: assignees.filter((n) => typeof n === 'number'),
  };
}

/**
 * The arrival window an order carries: minutes from its Earliest to its Latest
 * Request Date. 0 when both are empty (no window); undefined when the record
 * wasn't asked for them, so an Odoo without the fields never clears a window.
 */
export function windowOf(r: Record<string, unknown>): number | undefined {
  if (!('request_early' in r) || !('request_late' in r)) return undefined;
  const a = odooTime(r.request_early);
  const b = odooTime(r.request_late);
  return a !== undefined && b !== undefined && b > a ? Math.round((b - a) / 60_000) : 0;
}

function orderToTask(r: Record<string, unknown>, locs: Record<string, unknown>[]): OdooTask {
  const lid = Array.isArray(r.location_id) ? (r.location_id[0] as number) : undefined;
  const l = locs.find((x) => x.id === lid) ?? {};
  const address = [str(l.street), [str(l.city), str(l.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const start = odooTime(r.scheduled_date_start) ?? odooTime(r.date_start);
  const notes = [str(r.description), plainText(str(r.todo))].filter(Boolean).join('\n');
  return {
    id: r.id as number,
    name: str(r.name),
    customer: Array.isArray(r.location_id) ? str(r.location_id[1]) : '',
    phone: str(l.mobile) || str(l.phone),
    address,
    ...(start !== undefined ? { start } : {}),
    ...(odooTime(r.date_start) !== undefined ? { arrivedAt: odooTime(r.date_start) } : {}),
    stage: Array.isArray(r.stage_id) ? str(r.stage_id[1]) : '',
    notes: plainText(notes),
    assignees: Array.isArray(r.person_id) ? [r.person_id[0] as number] : [],
    ...(typeof r.scheduled_duration === 'number' && r.scheduled_duration > 0 ? { minutes: Math.round(r.scheduled_duration * 60) } : {}),
    ...(windowOf(r) !== undefined ? { windowMinutes: windowOf(r) } : {}),
  };
}

/** An Odoo job as a visit on the phone's schedule, so it shows with the day's other visits. */
export function taskToAppointment(t: OdooTask, now: number, existing?: Appointment): Appointment {
  const start = t.start ?? t.deadline ?? existing?.start ?? now;
  return {
    id: `odoo-${t.id}`,
    start,
    minutes: existing?.minutes ?? 60,
    ...(t.windowMinutes ? { windowMinutes: t.windowMinutes } : existing?.windowMinutes && t.windowMinutes === undefined ? { windowMinutes: existing.windowMinutes } : {}),
    ...(existing?.customerId ? { customerId: existing.customerId } : {}),
    ...(existing?.jobId ? { jobId: existing.jobId } : {}),
    name: t.customer || t.name,
    address: t.address,
    phone: t.phone,
    what: t.name,
    status: existing?.status ?? 'booked',
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}
