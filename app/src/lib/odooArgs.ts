/**
 * Turns the positional calls the app makes (`call('res.partner', 'write', [[id], vals])`)
 * into Odoo's /json/2 shape (`POST /json/2/res.partner/write` with named
 * arguments). Kept free of React and the network.
 *
 * Only methods named here (and the `action_*` / `button_*` family) are sent on
 * /json/2. Anything else, or a call whose arguments don't fit, returns null and
 * goes out the old /jsonrpc way, so nothing breaks.
 */
export interface JsonCall {
  path: string;
  body: Record<string, unknown>;
  /** Odoo's create answers with a list of ids; the app expects one id when it sent one record. */
  unwrapCreate: boolean;
}

/** Methods that run on the model (no ids), with the names of their positional arguments in order. */
export const MODEL_METHODS: Record<string, string[]> = {
  search_read: ['domain', 'fields', 'offset', 'limit', 'order'],
  search: ['domain', 'offset', 'limit', 'order'],
  search_count: ['domain'],
  fields_get: ['allfields', 'attributes'],
  default_get: ['fields_list'],
  name_search: ['name', 'domain', 'operator', 'limit'],
  name_create: ['name'],
  create: ['vals_list'],
};

/** Methods that run on records: the first argument is the list of ids, the rest are named here. */
export const RECORD_METHODS: Record<string, string[]> = {
  read: ['fields', 'load'],
  write: ['vals'],
  unlink: [],
  copy: ['default'],
  message_post: [],
  has_group: ['group_ext_id'],
  get_portal_url: ['suffix', 'report_type', 'download', 'query_string', 'anchor'],
};

const ACTION = /^(action|button)_/;

const isIds = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => typeof n === 'number');

export function toJson2(model: string, method: string, args: unknown[], kwargs: Record<string, unknown> = {}): JsonCall | null {
  if (!/^[a-z0-9_.]+$/i.test(model) || !/^[a-z0-9_]+$/i.test(method)) return null;
  const body: Record<string, unknown> = {};
  let unwrapCreate = false;
  let rest = args;
  let names: string[];
  if (method in MODEL_METHODS) {
    names = MODEL_METHODS[method];
  } else if (method in RECORD_METHODS || ACTION.test(method)) {
    if (!isIds(args[0])) return null;
    body.ids = args[0];
    rest = args.slice(1);
    names = RECORD_METHODS[method] ?? [];
  } else {
    return null;
  }
  if (rest.length > names.length) return null;
  rest.forEach((v, i) => {
    body[names[i]] = v;
  });
  if (method === 'create') {
    const v = body.vals_list;
    if (Array.isArray(v)) {
      // already a list of records
    } else if (v && typeof v === 'object') {
      body.vals_list = [v];
      unwrapCreate = true;
    } else {
      return null;
    }
  }
  for (const [k, v] of Object.entries(kwargs)) body[k] = v;
  // A kwargs `vals_list` on create is the same thing, in named form.
  if (method === 'create' && !('vals_list' in body)) return null;
  return { path: `${model}/${method}`, body, unwrapCreate };
}
