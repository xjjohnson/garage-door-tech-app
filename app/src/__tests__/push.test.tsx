import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ReactNode } from 'react';
import { setAddonForTests } from '../lib/addonStatus';
import { PUSH_PREF_KEY, PUSH_TOKEN_KEY, PushDevice, routeForPush, savePushPref, sendTestPush, syncPush, unregisterPush } from '../lib/push';
import { setPushState } from '../lib/pushState';
import { InvoicesProvider } from '../lib/useInvoices';
import { OdooProvider } from '../lib/useOdoo';
import { SettingsScreen } from '../screens/SettingsScreen';

function fakeDevice(over: Partial<PushDevice> = {}, shown: string[] = []): PushDevice {
  return {
    supported: () => true,
    permission: async () => 'granted',
    askPermission: async () => 'granted',
    token: async () => 'tok-1',
    showNow: async (t) => void shown.push(t),
    onTap: () => () => undefined,
    ...over,
  };
}
const caller = (calls: unknown[][] = [], reply: unknown = { id: 1 }) => ({ call: async (...a: unknown[]) => (calls.push(a), reply) }) as never;

beforeEach(async () => {
  await AsyncStorage.clear();
  setAddonForTests({ features: ['status', 'push'] });
  setPushState(null);
});

describe('push registration', () => {
  it('registers this phone with the add-on and remembers the address', async () => {
    const calls: unknown[][] = [];
    expect(await syncPush(caller(calls), fakeDevice())).toBe('on');
    expect(calls).toEqual([['fs_crew.push.device', 'fs_crew_register_device', ['tok-1', 'android', 'johnsons']]]);
    expect(await AsyncStorage.getItem(PUSH_TOKEN_KEY)).toBe('tok-1');
  });

  it('does nothing without the add-on push feature or on a build that cannot do push', async () => {
    const calls: unknown[][] = [];
    setAddonForTests({ features: ['status'] });
    expect(await syncPush(caller(calls), fakeDevice())).toBe('no-addon');
    setAddonForTests({ features: ['push'] });
    expect(await syncPush(caller(calls), null)).toBe('unsupported');
    expect(await syncPush(caller(calls), fakeDevice({ token: async () => null }))).toBe('unsupported');
    expect(calls).toEqual([]);
  });

  it('asks permission once, and a "no" is not registered', async () => {
    const calls: unknown[][] = [];
    const asked: number[] = [];
    const dev = fakeDevice({ permission: async () => 'undetermined', askPermission: async () => (asked.push(1), 'denied') });
    expect(await syncPush(caller(calls), dev)).toBe('denied');
    expect(asked).toHaveLength(1);
    expect(calls).toEqual([]);
  });

  it('turned off by the person: gives the address back and does not register', async () => {
    const calls: unknown[][] = [];
    await syncPush(caller(calls), fakeDevice());
    await savePushPref(false);
    expect(await AsyncStorage.getItem(PUSH_PREF_KEY)).toBe('off');
    calls.length = 0;
    expect(await syncPush(caller(calls), fakeDevice())).toBe('off');
    expect(calls).toEqual([['fs_crew.push.device', 'fs_crew_unregister_device', ['tok-1']]]);
    expect(await AsyncStorage.getItem(PUSH_TOKEN_KEY)).toBeNull();
  });

  it('a failed call is "error", never a throw', async () => {
    const bad = { call: async () => { throw new Error('boom'); } } as never;
    expect(await syncPush(bad, fakeDevice())).toBe('error');
    await AsyncStorage.setItem(PUSH_TOKEN_KEY, 'x');
    await expect(unregisterPush(bad)).resolves.toBeUndefined();
  });
});

describe('test notification', () => {
  it('uses the add-on test when it reaches a phone', async () => {
    const calls: unknown[][] = [];
    const r = await sendTestPush(caller(calls, 2), fakeDevice());
    expect(r.via).toBe('odoo');
    expect(calls).toEqual([['fs_crew.push', 'send_test', []]]);
  });

  it('falls back to one on this phone and says what it proves', async () => {
    const shown: string[] = [];
    const bad = { call: async () => { throw new Error('Only an Odoo administrator can do this.'); } } as never;
    const r = await sendTestPush(bad, fakeDevice({}, shown));
    expect(r.via).toBe('local');
    expect(r.text).toMatch(/this phone only/);
    expect(shown).toHaveLength(1);
  });

  it('says so when notifications are off or the build cannot do it', async () => {
    expect((await sendTestPush(null, null)).via).toBe('none');
    const off = fakeDevice({ permission: async () => 'denied', askPermission: async () => 'denied' });
    expect((await sendTestPush(null, off)).text).toMatch(/phone settings/);
  });
});

describe('tap to open', () => {
  const jobs = [{ id: 'j1', odooJob: { model: 'fsm.order', id: 42 } }, { id: 'j2' }];
  it('opens the job that matches the Odoo order', () => {
    expect(routeForPush({ fsm_order_id: '42' }, jobs)).toEqual({ pathname: '/job/[id]', params: { id: 'j1' } });
    expect(routeForPush({ model: 'fsm.order', id: '42' }, jobs)).toEqual({ pathname: '/job/[id]', params: { id: 'j1' } });
  });
  it('opens the schedule for a job the phone does not have yet, and nothing for unknown data', () => {
    expect(routeForPush({ fsm_order_id: '99' }, jobs)).toEqual({ pathname: '/schedule' });
    expect(routeForPush({ screen: 'follow_ups' }, jobs)).toEqual({ pathname: '/follow-ups' });
    expect(routeForPush({ screen: 'nope' }, jobs)).toBeNull();
    expect(routeForPush({}, jobs)).toBeNull();
  });
});

describe('Settings alerts', () => {
  const wrap = ({ children }: { children: ReactNode }) => (
    <InvoicesProvider>
      <OdooProvider>{children}</OdooProvider>
    </InvoicesProvider>
  );
  const settle = async () => {
    for (let i = 0; i < 5; i++) await act(async () => undefined);
  };

  it('hides the alerts section where push cannot work', async () => {
    await render(<SettingsScreen pushDevice={null} />, { wrapper: wrap });
    await settle();
    expect(screen.queryByTestId('settings-push')).toBeNull();
  });

  it('shows a test button that shows an alert on this phone', async () => {
    const shown: string[] = [];
    await render(<SettingsScreen pushDevice={fakeDevice({}, shown)} />, { wrapper: wrap });
    await settle();
    expect(screen.getByTestId('settings-push')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('settings-push-test'));
    await settle();
    expect(screen.getByTestId('settings-push-result')).toHaveTextContent(/this phone only/);
    expect(shown).toHaveLength(1);
  });
});
