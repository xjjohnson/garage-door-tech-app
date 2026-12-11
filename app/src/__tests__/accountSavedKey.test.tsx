import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { KNOWN_KEY } from '../lib/dbSwitch';
import { dbId, secretFor } from '../lib/dbSwitch';
import { renderApp } from '../testing/renderApp';

const store: Record<string, string> = {};
jest.mock('../lib/secrets', () => {
  const mem = {
    get: async (k: string) => store[k] ?? null,
    set: async (k: string, v: string) => {
      store[k] = v;
    },
    remove: async (k: string) => {
      delete store[k];
    },
  };
  return { NO_SECRETS: mem, deviceSecrets: () => mem };
});

const settle = async () => {
  for (let i = 0; i < 8; i++) await act(async () => { jest.advanceTimersByTime(500); });
};

describe('Accounts: saved key', () => {
  it('says the saved key no longer works (and stops calling it saved) when Odoo turns it down', async () => {
    const other = { url: 'https://other.example.com', db: 'other', login: 'me@example.com' };
    await AsyncStorage.clear();
    await AsyncStorage.setItem(KNOWN_KEY, JSON.stringify([{ id: dbId(other), ...other, lastUsed: 1 }]));
    store[secretFor(dbId(other))] = 'old-dead-key';
    (globalThis as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: false }), text: async () => '{"result":false}' }));
    await renderApp('/accounts');
    await settle();
    await act(async () => {
      fireEvent.press(screen.getByTestId('account-tap-other'));
    });
    await settle();
    await settle();
    expect(screen.getByTestId('account-error')).toHaveTextContent(/saved on this phone no longer works/);
    expect(screen.queryByText(/saved, leave empty/)).toBeNull();
    expect(store[secretFor(dbId(other))]).toBeUndefined();
  });
});
