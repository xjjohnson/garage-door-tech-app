import { toJson2 } from '../lib/odooArgs';
import { Fetch, OdooClient, OdooError } from '../lib/odoo';
import { setOldRouteForced } from '../lib/devFlags';
import { resetKeyHealth, keyPaused } from '../lib/keyHealth';

describe('toJson2 (positional call in, named /json/2 request out)', () => {
  const cases: [string, string, unknown[], Record<string, unknown>, string, Record<string, unknown>][] = [
    ['res.partner', 'search_read', [[['id', '=', 1]]], { fields: ['name'], limit: 5, order: 'name asc' }, 'res.partner/search_read', { domain: [['id', '=', 1]], fields: ['name'], limit: 5, order: 'name asc' }],
    ['res.partner', 'search', [[]], { limit: 1 }, 'res.partner/search', { domain: [], limit: 1 }],
    ['res.partner', 'search_count', [[['a', '=', 1]]], {}, 'res.partner/search_count', { domain: [['a', '=', 1]] }],
    ['res.partner', 'read', [[1, 2]], { fields: ['name'] }, 'res.partner/read', { ids: [1, 2], fields: ['name'] }],
    ['res.partner', 'read', [[1], ['name']], {}, 'res.partner/read', { ids: [1], fields: ['name'] }],
    ['res.partner', 'write', [[3], { name: 'x' }], {}, 'res.partner/write', { ids: [3], vals: { name: 'x' } }],
    ['res.partner', 'unlink', [[3]], {}, 'res.partner/unlink', { ids: [3] }],
    ['res.partner', 'fields_get', [], { attributes: ['type'] }, 'res.partner/fields_get', { attributes: ['type'] }],
    ['res.partner', 'default_get', [['name']], {}, 'res.partner/default_get', { fields_list: ['name'] }],
    ['res.partner', 'name_search', ['pat'], { limit: 3 }, 'res.partner/name_search', { name: 'pat', limit: 3 }],
    ['sale.order', 'action_confirm', [[9]], {}, 'sale.order/action_confirm', { ids: [9] }],
    ['account.move', 'button_draft', [[9]], { context: { a: 1 } }, 'account.move/button_draft', { ids: [9], context: { a: 1 } }],
    ['sale.order', 'message_post', [[9]], { body: 'hi' }, 'sale.order/message_post', { ids: [9], body: 'hi' }],
    ['res.users', 'has_group', [[2], 'base.group_user'], {}, 'res.users/has_group', { ids: [2], group_ext_id: 'base.group_user' }],
  ];
  it.each(cases)('%s.%s', (model, method, args, kwargs, path, body) => {
    const j = toJson2(model, method, args, kwargs);
    expect(j?.path).toBe(path);
    expect(j?.body).toEqual(body);
  });

  it('create: one record becomes a list and is unwrapped, a list stays a list', () => {
    const one = toJson2('res.partner', 'create', [{ name: 'x' }])!;
    expect(one.body).toEqual({ vals_list: [{ name: 'x' }] });
    expect(one.unwrapCreate).toBe(true);
    const many = toJson2('res.partner', 'create', [[{ name: 'x' }, { name: 'y' }]])!;
    expect(many.unwrapCreate).toBe(false);
  });

  it('anything unknown or oddly shaped goes the old way', () => {
    expect(toJson2('res.partner', 'fs_crew_create_once', [{}])).toBeNull();
    expect(toJson2('res.partner', 'write', [5, {}])).toBeNull();
    expect(toJson2('res.partner', 'search_read', [[], ['name'], 0, 5, 'x', 'extra'])).toBeNull();
    expect(toJson2('res.users', 'has_group', ['base.group_user'])).toBeNull();
  });
});

type Seen = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

/** A pretend Odoo with both routes. `json2` false answers 404 on /json/2 like an older Odoo. */
function server(opts: { json2?: boolean; key?: string; password?: string; status?: Record<string, number> } = {}) {
  const { json2 = true, key = 'K', password = 'pw' } = opts;
  const seen: Seen[] = [];
  const fetchFn: Fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ url, headers: init.headers, body });
    const send = (status: number, data: unknown) => ({ ok: status < 400, status, json: async () => data });
    if (url.includes('/json/2/')) {
      if (!json2) return { ok: false, status: 404, json: async () => { throw new Error('not json'); } };
      if (init.headers.Authorization !== `bearer ${key}`) return send(401, { message: 'Invalid apikey' });
      const path = url.split('/json/2/')[1];
      const forced = opts.status?.[path];
      if (forced) return send(forced, { name: 'x', message: forced === 422 ? 'bad args' : 'boom' });
      if (path === 'res.users/context_get') return send(200, { lang: 'en_US', tz: 'UTC' });
      if (path === 'res.users/search_read') return send(200, [{ id: 2 }]);
      if (path === 'res.users/read') return send(200, [{ id: 2, name: 'Justin', partner_id: [90, 'J'] }]);
      if (path === 'fsm.order/fields_get') return send(404, { name: 'x', message: 'Not found' });
      if (path === 'project.task/fields_get') return send(404, { message: 'nope' });
      if (path.endsWith('/fields_get')) return send(200, {});
      if (path === 'res.partner/create') return send(200, [77]);
      return send(200, []);
    }
    const p = body.params;
    if (p.service === 'common') return send(200, { result: p.args[2] === password || p.args[2] === key ? 2 : false });
    const [, , secret, model, method] = p.args;
    if (secret !== password && secret !== key) return send(200, { error: { message: 'x', data: { name: 'odoo.exceptions.AccessDenied', message: 'Access Denied' } } });
    if (model === 'res.users' && method === 'read') return send(200, { result: [{ id: 2, name: 'Justin', partner_id: [90, 'J'] }] });
    if (method === 'fields_get') return send(200, { result: {} });
    if (method === 'create') return send(200, { result: 88 });
    return send(200, { result: [] });
  };
  return { fetchFn, seen };
}

const login = { url: 'https://o.test', db: 'd', login: 'j@x.test' };
beforeEach(() => {
  resetKeyHealth();
  setOldRouteForced(false);
});

describe('/json/2 route', () => {
  it('signs in with a key on /json/2 and sends calls there with the key as bearer and the database header', async () => {
    const s = server();
    const c = await OdooClient.signIn(s.fetchFn, login, 'K');
    expect(c.session.route).toBe('json2');
    expect(c.session.uid).toBe(2);
    expect(s.seen.some((r) => r.url.endsWith('/jsonrpc'))).toBe(false);
    s.seen.length = 0;
    await c.call('res.partner', 'search_read', [[['id', '=', 1]]], { fields: ['name'] });
    expect(s.seen[0].url).toBe('https://o.test/json/2/res.partner/search_read');
    expect(s.seen[0].headers.Authorization).toBe('bearer K');
    expect(s.seen[0].headers['X-Odoo-Database']).toBe('d');
    expect(s.seen[0].body).toEqual({ domain: [['id', '=', 1]], fields: ['name'] });
  });

  it('create answers one id, not a list', async () => {
    const c = await OdooClient.signIn(server().fetchFn, login, 'K');
    expect(await c.call('res.partner', 'create', [{ name: 'x' }])).toBe(77);
  });

  it('a password stays on /jsonrpc', async () => {
    const s = server();
    const c = await OdooClient.signIn(s.fetchFn, login, 'pw');
    expect(c.session.route).toBe('jsonrpc');
    s.seen.length = 0;
    expect(await c.call('res.partner', 'create', [{ name: 'x' }])).toBe(88);
    expect(s.seen[0].url).toBe('https://o.test/jsonrpc');
  });

  it('an older Odoo with no /json/2 uses /jsonrpc for the whole session', async () => {
    const s = server({ json2: false });
    const c = await OdooClient.signIn(s.fetchFn, login, 'K');
    expect(c.session.route).toBe('jsonrpc');
  });

  it('a wrong key is a sign-in error', async () => {
    await expect(OdooClient.signIn(server().fetchFn, login, 'nope')).rejects.toMatchObject({ kind: 'login' });
  });

  it('a method not in the table goes out on /jsonrpc, only for that call', async () => {
    const s = server();
    const c = await OdooClient.signIn(s.fetchFn, login, 'K');
    s.seen.length = 0;
    await c.call('res.partner', 'fs_crew_something', [{}]);
    expect(s.seen[0].url).toBe('https://o.test/jsonrpc');
    await c.call('res.partner', 'search_count', [[]]);
    expect(s.seen[1].url).toContain('/json/2/');
  });

  it('a 422 sends that one call the old way', async () => {
    const s = server({ status: { 'res.partner/search_count': 422 } });
    const c = await OdooClient.signIn(s.fetchFn, login, 'K');
    s.seen.length = 0;
    await c.call('res.partner', 'search_count', [[]]);
    expect(s.seen.map((r) => r.url.replace('https://o.test', ''))).toEqual(['/json/2/res.partner/search_count', '/jsonrpc']);
  });

  it('after a 422, the same kind of call goes straight the old way', async () => {
    const s = server({ status: { 'res.partner/search_count': 422 } });
    const c = await OdooClient.signIn(s.fetchFn, login, 'K');
    await c.call('res.partner', 'search_count', [[]]);
    s.seen.length = 0;
    await c.call('res.partner', 'search_count', [[]]);
    expect(s.seen.map((r) => r.url.replace('https://o.test', ''))).toEqual(['/jsonrpc']);
  });

  it('a 500 is an error and is not sent again the old way', async () => {
    const s = server({ status: { 'res.partner/write': 500 } });
    const c = await OdooClient.signIn(s.fetchFn, login, 'K');
    s.seen.length = 0;
    await expect(c.call('res.partner', 'write', [[1], { name: 'x' }])).rejects.toMatchObject({ kind: 'server', message: 'boom' });
    expect(s.seen).toHaveLength(1);
  });

  it('a 401 mid-session counts as a refused key, twice pauses', async () => {
    const s = server({ status: { 'res.partner/search_count': 401 } });
    const c = await OdooClient.signIn(s.fetchFn, login, 'K');
    // The fake answers 401 for a wrong bearer only; use a client whose key went bad.
    const bad = new OdooClient(s.fetchFn, c.session, 'old');
    const e1 = await bad.call('res.partner', 'search_count', [[]]).catch((e) => e);
    expect(e1).toBeInstanceOf(OdooError);
    expect((e1 as OdooError).kind).toBe('login');
    expect(keyPaused()).toBe(false);
    await bad.call('res.partner', 'search_count', [[]]).catch(() => undefined);
    expect(keyPaused()).toBe(true);
  });

  it('a missing Odoo app still reads as "does not exist" so the app skips it', async () => {
    const c = await OdooClient.signIn(server().fetchFn, login, 'K');
    expect(c.session.kind).toBe('none');
  });

  it('the Developer switch sends calls the old way', async () => {
    const s = server();
    const c = await OdooClient.signIn(s.fetchFn, login, 'K');
    setOldRouteForced(true);
    s.seen.length = 0;
    await c.call('res.partner', 'search_count', [[]]);
    expect(s.seen[0].url).toBe('https://o.test/jsonrpc');
  });
});
