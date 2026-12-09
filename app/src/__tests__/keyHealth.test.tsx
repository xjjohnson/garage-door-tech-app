import { Fetch, OdooClient, OdooError } from '../lib/odoo';
import { keyPaused, onKeyHealth, resetKeyHealth } from '../lib/keyHealth';

const login = { url: 'https://o.test', db: 'd', login: 'j@x.test' };

/** A pretend Odoo whose answer to object calls can be switched: ok, wrong key, server error, or unreachable. */
function server() {
  const s = { mode: 'ok' as 'ok' | 'denied' | 'error' | 'down', objectCalls: 0, authOk: true };
  const fetchFn: Fetch = async (_u, init) => {
    const { params } = JSON.parse(init.body);
    const reply = (result: unknown) => ({ ok: true, status: 200, json: async () => ({ result }) });
    if (params.service === 'common') return reply(s.authOk ? 2 : false);
    s.objectCalls++;
    if (s.mode === 'down') throw new Error('offline');
    if (s.mode === 'denied') return { ok: true, status: 200, json: async () => ({ error: { message: 'x', data: { name: 'odoo.exceptions.AccessDenied', message: 'Access Denied' } } }) };
    if (s.mode === 'error') return { ok: true, status: 200, json: async () => ({ error: { message: 'boom', data: { name: 'ValueError', message: 'boom' } } }) };
    if (params.args[3] === 'res.users' && params.args[4] === 'read') return reply([{ id: 2, name: 'J' }]);
    return reply([]);
  };
  return { s, fetchFn };
}

async function client(fetchFn: Fetch) {
  return OdooClient.signIn(fetchFn, login, 'key');
}

const hit = (c: OdooClient) => c.call('res.partner', 'search_read', [[]]).catch((e) => e);

beforeEach(() => resetKeyHealth());

describe('dead key handling', () => {
  it('pauses after two wrong-key answers in a row, and then sends nothing', async () => {
    const { s, fetchFn } = server();
    const c = await client(fetchFn);
    const seen = jest.fn();
    onKeyHealth(seen);
    s.mode = 'denied';
    s.objectCalls = 0;
    await hit(c);
    expect(keyPaused()).toBe(false);
    await hit(c);
    expect(keyPaused()).toBe(true);
    expect(seen).toHaveBeenCalledTimes(1);
    const before = s.objectCalls;
    const e = await hit(c);
    expect(e).toBeInstanceOf(OdooError);
    expect((e as OdooError).kind).toBe('login');
    expect(s.objectCalls).toBe(before);
  });

  it('one odd reply between good ones does not pause', async () => {
    const { s, fetchFn } = server();
    const c = await client(fetchFn);
    s.mode = 'denied';
    await hit(c);
    s.mode = 'ok';
    await hit(c);
    s.mode = 'denied';
    await hit(c);
    expect(keyPaused()).toBe(false);
  });

  it('network failures and server errors never count', async () => {
    const { s, fetchFn } = server();
    const c = await client(fetchFn);
    s.mode = 'down';
    for (let i = 0; i < 4; i++) await hit(c);
    s.mode = 'error';
    for (let i = 0; i < 4; i++) await hit(c);
    expect(keyPaused()).toBe(false);
  });

  it('a network failure between two wrong-key answers does not break the run silently', async () => {
    const { s, fetchFn } = server();
    const c = await client(fetchFn);
    s.mode = 'denied';
    await hit(c);
    s.mode = 'down';
    await hit(c);
    s.mode = 'denied';
    await hit(c);
    expect(keyPaused()).toBe(true);
  });

  it('a fresh sign-in resumes calls', async () => {
    const { s, fetchFn } = server();
    const c = await client(fetchFn);
    s.mode = 'denied';
    await hit(c);
    await hit(c);
    expect(keyPaused()).toBe(true);
    s.mode = 'ok';
    expect(resetKeyHealth()).toBe(true);
    const fresh = await client(fetchFn);
    expect(await hit(fresh)).toEqual([]);
  });
});
