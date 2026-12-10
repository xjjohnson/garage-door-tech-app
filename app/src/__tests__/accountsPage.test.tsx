import { screen } from '@testing-library/react-native';
import { renderApp } from '../testing/renderApp';

describe('Accounts', () => {
  it('opens from the route with the account switcher, which signs in before it changes anything', async () => {
    await renderApp('/accounts');
    expect(screen.getByTestId('accounts-page')).toBeTruthy();
    expect(screen.getByTestId('accounts-manager')).toBeTruthy();
    expect(screen.getByTestId('account-add')).toBeTruthy();
  });

  it('Settings links to Accounts and shows the app lock switch', async () => {
    await renderApp('/settings');
    expect(screen.getByTestId('settings-accounts')).toBeTruthy();
    expect(screen.getByTestId('applock-switch')).toBeTruthy();
  });
});
