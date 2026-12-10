import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { KNOWN_KEY, LIVE_KEY } from '../lib/dbSwitch';
import { ODOO_STORAGE_KEY } from '../lib/odoo';
import { renderApp } from '../testing/renderApp';

const settle = async () => {
  for (let i = 0; i < 8; i++) await act(async () => { jest.advanceTimersByTime(500); });
};

async function seed() {
  await AsyncStorage.clear();
  await AsyncStorage.setItem(ODOO_STORAGE_KEY, JSON.stringify({ url: 'https://test.example.com', db: 'test', login: 'me@example.com' }));
  await AsyncStorage.setItem(
    KNOWN_KEY,
    JSON.stringify([
      { id: 'https://test.example.com|test', url: 'https://test.example.com', db: 'test', login: 'me@example.com', lastUsed: 2 },
      { id: 'https://live.example.com|live', url: 'https://live.example.com', db: 'live', login: 'boss@example.com', lastUsed: 1 },
    ]),
  );
  await AsyncStorage.setItem(LIVE_KEY, 'https://live.example.com|live');
}

describe('Accounts cards', () => {
  it('shows a card per account with test and live markers', async () => {
    await seed();
    await renderApp('/accounts');
    await settle();
    expect(screen.getByTestId('account-card-test')).toBeTruthy();
    expect(screen.getByTestId('account-card-live')).toBeTruthy();
    expect(screen.getByTestId('account-test-test')).toBeTruthy();
    expect(screen.queryByTestId('account-test-live')).toBeNull();
    expect(screen.queryByText('Check and switch')).toBeNull();
  });

  it('opens a friendly add form with a show/hide for the key', async () => {
    await seed();
    await renderApp('/accounts');
    await settle();
    await act(async () => {
      fireEvent.press(screen.getByTestId('account-add'));
    });
    await settle();
    expect(screen.getByTestId('account-form')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('Show'));
    });
    await settle();
    expect(screen.getByText('Hide')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('account-check'));
    });
    await settle();
    await settle();
    expect(screen.getByTestId('account-error')).toHaveTextContent(/Type the web address/);
  });

  it('asks before removing an account, then forgets it', async () => {
    await seed();
    await renderApp('/accounts');
    await settle();
    await act(async () => {
      fireEvent.press(screen.getByTestId('account-remove-live'));
    });
    await settle();
    expect(screen.getByTestId('account-ask')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('account-ask-yes'));
    });
    await settle();
    await settle();
    expect(JSON.parse((await AsyncStorage.getItem(KNOWN_KEY)) as string)).toHaveLength(1);
    expect(screen.queryByTestId('account-card-live')).toBeNull();
    expect(await AsyncStorage.getItem(LIVE_KEY)).toBeNull();
  });
});
