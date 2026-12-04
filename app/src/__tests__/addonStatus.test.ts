import AsyncStorage from '@react-native-async-storage/async-storage';
import { ADDON_KEY, addonHas, addonInfo, addonLine, APP_WANTS_COMPAT, loadAddon, parseStatus, refreshAddon, setAddonForTests } from '../lib/addonStatus';
import { OdooError } from '../lib/odoo';

const STATUS = { addon: 'fs_crew', version: '0.10.0', compatible: 1, features: ['status', 'roles', 'business_settings'], modules: { fs_crew: '0.10.0' }, restart_pending: false };

beforeEach(async () => {
  setAddonForTests(null);
  await AsyncStorage.clear();
});

describe('add-on status', () => {
  it('reads a good answer and offers only the features it lists', async () => {
    const calls: unknown[][] = [];
    await refreshAddon({ call: async (...a: unknown[]) => (calls.push(a), STATUS) } as never);
    expect(calls).toEqual([['fs_crew.status', 'get_status', []]]);
    expect(addonInfo().state).toBe('ok');
    expect(addonHas('roles')).toBe(true);
    expect(addonHas('maintenance_plans')).toBe(false);
  });

  it('treats "no such model" and any other server error as absent, without throwing', async () => {
    setAddonForTests({ features: ['roles'] });
    await refreshAddon({ call: async () => { throw new OdooError("Object fs_crew.status doesn't exist", 'server'); } } as never);
    expect(addonInfo().state).toBe('absent');
    expect(addonHas('roles')).toBe(false);
  });

  it('keeps the last answer when there is no signal', async () => {
    setAddonForTests({ features: ['roles'] });
    await refreshAddon({ call: async () => { throw new OdooError("Couldn't reach Odoo.", 'network'); } } as never);
    expect(addonHas('roles')).toBe(true);
  });

  it('keeps the last answer on a timeout', async () => {
    jest.useFakeTimers();
    setAddonForTests({ features: ['roles'] });
    const p = refreshAddon({ call: () => new Promise(() => undefined) } as never);
    await jest.advanceTimersByTimeAsync(4100);
    await p;
    jest.useRealTimers();
    expect(addonHas('roles')).toBe(true);
  });

  it('uses no feature when the add-on is too old or too new for this app', () => {
    expect(parseStatus({ ...STATUS, compatible: APP_WANTS_COMPAT + 1 }).state).toBe('newer');
    expect(parseStatus({ ...STATUS, compatible: APP_WANTS_COMPAT - 1 }).state).toBe('old');
    setAddonForTests({ state: 'newer', features: ['roles'] });
    expect(addonHas('roles')).toBe(false);
    expect(addonLine(addonInfo()).state).toBe('warn');
  });

  it('is absent for a reply that is not the add-on', () => {
    expect(parseStatus(null).state).toBe('absent');
    expect(parseStatus({ addon: 'other' }).state).toBe('absent');
  });

  it('is remembered on the phone for offline use, and forgotten when the add-on goes', async () => {
    await refreshAddon({ call: async () => STATUS } as never);
    setAddonForTests(null);
    await loadAddon();
    expect(addonHas('business_settings')).toBe(true);
    await refreshAddon({ call: async () => { throw new OdooError('gone', 'server'); } } as never);
    expect(await AsyncStorage.getItem(ADDON_KEY)).toBeNull();
  });

  it('describes each state in plain words', () => {
    expect(addonLine(addonInfo()).text).toMatch(/not installed/);
    setAddonForTests({ version: '0.10.0', modules: { fs_crew: '0.10.0' }, restartPending: true });
    expect(addonLine(addonInfo()).text).toMatch(/0\.10\.0.*restart is waiting/);
    setAddonForTests({ state: 'old', version: '0.0.1' });
    expect(addonLine(addonInfo()).text).toMatch(/older than this app wants/);
  });
});
