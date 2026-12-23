import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Fetch, OdooClient, readRetry } from '../lib/odoo';
import { SaveBanner } from '../components/SaveBanner';
import { resetSaveGuard, saveLocal, unsavedLabels } from '../lib/saveGuard';

const login = { url: 'https://odoo.test', db: 'd', login: 'a@b.c' };

/** A pretend Odoo on /jsonrpc whose objects calls fail the first `drops` times. */
function flaky(drops: number) {
  const calls: string[] = [];
  let dropped = 0;
  const fetchFn: Fetch = async (_url, init) => {
    const { params } = JSON.parse(init.body);
    const reply = (result: unknown) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
    if (params.service === 'common') return reply(2);
    const [, , , model, method] = params.args as string[];
    if (model === 'res.users' && method === 'read') return reply([{ name: 'A', partner_id: false }]);
    if (model === 'res.partner' && method === 'search_read' && params.args[5] === 'probe') return reply([]);
    if (method === 'fields_get') return reply({});
    calls.push(`${model}.${method}`);
    if (dropped < drops) {
      dropped++;
      throw new Error('signal lost');
    }
    return reply(method === 'write' ? true : [{ id: 1 }]);
  };
  return { fetchFn, calls };
}

describe('Reads retry on a lost signal', () => {
  afterEach(() => {
    readRetry.waits = [0, 0];
  });

  it('asks a read again, up to twice, and then gives up', async () => {
    readRetry.waits = [1, 1];
    const ok = flaky(2);
    const c = await OdooClient.signIn(ok.fetchFn, login, 'k');
    await expect(c.call('res.partner', 'search_read', [[]], {})).resolves.toEqual([{ id: 1 }]);
    expect(ok.calls.filter((x) => x === 'res.partner.search_read')).toHaveLength(3);

    const dead = flaky(99);
    const c2 = await OdooClient.signIn(dead.fetchFn, login, 'k');
    await expect(c2.call('res.partner', 'search_read', [[]], {})).rejects.toThrow(/Couldn't reach Odoo/);
    expect(dead.calls.filter((x) => x === 'res.partner.search_read')).toHaveLength(3);
  });

  it('never asks a write again', async () => {
    readRetry.waits = [1, 1];
    const f = flaky(1);
    const c = await OdooClient.signIn(f.fetchFn, login, 'k');
    await expect(c.call('res.partner', 'write', [[1], { name: 'x' }])).rejects.toThrow(/Couldn't reach Odoo/);
    expect(f.calls.filter((x) => x === 'res.partner.write')).toHaveLength(1);
  });
});

describe('Saving on the phone', () => {
  beforeEach(() => resetSaveGuard());

  it('says what did not save and saves it when the phone allows', async () => {
    await render(<SaveBanner />);
    expect(screen.queryByTestId('save-banner')).toBeNull();
    const spy = jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk full'));
    await act(async () => {
      await saveLocal('k1', 'jobs', '[1]');
    });
    expect(unsavedLabels()).toEqual(['jobs']);
    expect(screen.getByTestId('save-banner')).toBeTruthy();
    expect(screen.getByText(/Couldn't save jobs on this phone/)).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('save-banner-retry'));
    });
    expect(screen.queryByTestId('save-banner')).toBeNull();
    expect(await AsyncStorage.getItem('k1')).toBe('[1]');
    spy.mockRestore();
  });

  it('clears the notice when a newer save of the same store works', async () => {
    const spy = jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('x'));
    await saveLocal('k2', 'schedule', 'a');
    expect(unsavedLabels()).toEqual(['schedule']);
    await saveLocal('k2', 'schedule', 'b');
    expect(unsavedLabels()).toEqual([]);
    spy.mockRestore();
  });
});
