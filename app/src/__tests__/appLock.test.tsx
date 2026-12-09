import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AppLockRow } from '../components/AppLockRow';
import { LockGate } from '../components/LockGate';
import { Authenticator, LOCK_KEY, loadLock, parseLock, saveLock, shouldLock } from '../lib/appLock';
import { isShared } from '../lib/dbSwitch';

const auth = (over: Partial<{ available: 'ok' | 'no-lock' | 'unsupported'; pass: boolean }> = {}): Authenticator & { asked: number } => {
  const a = { asked: 0, available: async () => over.available ?? 'ok', authenticate: async () => { a.asked++; return over.pass ?? true; } };
  return a as Authenticator & { asked: number };
};

beforeEach(async () => {
  await AsyncStorage.clear();
  await loadLock();
});

describe('lock timing', () => {
  it('locks only when on and the app was away long enough', () => {
    const on = { on: true, afterSec: 60 };
    expect(shouldLock(on, 0, 59_000)).toBe(false);
    expect(shouldLock(on, 0, 60_000)).toBe(true);
    expect(shouldLock({ on: true, afterSec: 0 }, 5, 5)).toBe(true);
    expect(shouldLock({ ...on, on: false }, 0, 999_999)).toBe(false);
    expect(shouldLock(on, null, 999_999)).toBe(false);
  });
  it('reads damaged or odd saved settings as off with the default time', () => {
    expect(parseLock('nope')).toEqual({ on: false, afterSec: 60 });
    expect(parseLock(JSON.stringify({ on: true, afterSec: 7 }))).toEqual({ on: true, afterSec: 60 });
    expect(parseLock(JSON.stringify({ on: true, afterSec: 300 }))).toEqual({ on: true, afterSec: 300 });
  });
  it('the setting is kept when switching databases', () => {
    expect(isShared(LOCK_KEY)).toBe(true);
  });
});

describe('Settings switch', () => {
  it('stays off and says so when the phone has no screen lock', async () => {
    const a = auth({ available: 'no-lock' });
    const screen = await render(<AppLockRow auth={a} />);
    await act(async () => fireEvent(screen.getByTestId('applock-switch'), 'valueChange', true));
    expect(screen.getByTestId('applock-note').props.children).toMatch(/Set a screen lock/);
    expect(a.asked).toBe(0);
    expect((await loadLock()).on).toBe(false);
  });

  it('stays off when the phone does not confirm it was you', async () => {
    const screen = await render(<AppLockRow auth={auth({ pass: false })} />);
    await act(async () => fireEvent(screen.getByTestId('applock-switch'), 'valueChange', true));
    expect((await loadLock()).on).toBe(false);
  });

  it('turns on after the phone confirms, then off again', async () => {
    const screen = await render(<AppLockRow auth={auth()} />);
    await act(async () => fireEvent(screen.getByTestId('applock-switch'), 'valueChange', true));
    expect((await loadLock()).on).toBe(true);
    await act(async () => fireEvent(screen.getByTestId('applock-switch'), 'valueChange', false));
    expect((await loadLock()).on).toBe(false);
  });
});

describe('lock screen', () => {
  it('shows nothing when the lock is off', async () => {
    const a = auth();
    const screen = await render(<LockGate auth={a} />);
    await waitFor(() => expect(screen.queryByTestId('lock-gate')).toBeNull());
    expect(a.asked).toBe(0);
  });

  it('opens locked and unlocks when the phone says yes', async () => {
    await saveLock({ on: true, afterSec: 60 });
    const a = auth();
    const screen = await render(<LockGate auth={a} />);
    await waitFor(() => expect(a.asked).toBe(1));
    await waitFor(() => expect(screen.queryByTestId('lock-gate')).toBeNull());
  });

  it('stays locked when the phone says no, and can ask again', async () => {
    await saveLock({ on: true, afterSec: 60 });
    const a = auth({ pass: false });
    const screen = await render(<LockGate auth={a} />);
    await waitFor(() => expect(a.asked).toBe(1));
    expect(screen.getByTestId('lock-gate')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByTestId('lock-unlock')));
    expect(a.asked).toBe(2);
    expect(screen.getByTestId('lock-gate')).toBeTruthy();
  });

  it('does not lock an older app that has no way to ask', async () => {
    await saveLock({ on: true, afterSec: 60 });
    const screen = await render(<LockGate auth={null} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('lock-gate')).toBeNull();
  });
});
