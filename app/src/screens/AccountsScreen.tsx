import * as Updates from 'expo-updates';
import { Text } from '../components/AppText';
import { DatabaseSwitcher } from '../components/DatabaseSwitcher';
import { describePending } from '../lib/pending';
import { usePending } from '../lib/usePending';
import { colors, fs } from '../theme';

/**
 * Accounts: the Odoo accounts this phone has used (for example a test copy and the live one), and a way to
 * switch between them. Each account keeps its own copy of the phone's data and its own key in the keystore; nothing
 * from one is ever sent to another (see src/lib/dbSwitch.ts).
 */
export function AccountsScreen({ restart = () => Updates.reloadAsync() }: { restart?: () => Promise<unknown> }) {
  const pending = usePending();
  return (
    <>
      <Text style={{ color: colors.muted, fontSize: fs(15) }}>Pick an account the phone has used, or type a new one. The app signs in first and only then switches, and anything not sent yet stays with the account it was made for.</Text>
      <DatabaseSwitcher pendingText={pending.total ? describePending(pending) : ''} restart={restart} />
    </>
  );
}
