import { Page } from '../components/Page';
import { AccountsScreen } from '../screens/AccountsScreen';

export default function AccountsRoute() {
  return (
    <Page title="Accounts" testID="accounts-page">
      <AccountsScreen />
    </Page>
  );
}
