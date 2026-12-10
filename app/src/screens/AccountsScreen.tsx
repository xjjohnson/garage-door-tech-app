import * as Updates from 'expo-updates';
import { AccountsManager } from '../components/AccountsManager';
import { describePending } from '../lib/pending';
import { usePending } from '../lib/usePending';

/**
 * Accounts: the Odoo accounts this phone has used (for example a test copy and the live one), and a way to
 * switch between them. Each account keeps its own copy of the phone's data and its own key in the keystore; nothing
 * from one is ever sent to another (see src/lib/dbSwitch.ts).
 */
export function AccountsScreen({ restart = () => Updates.reloadAsync() }: { restart?: () => Promise<unknown> }) {
  const pending = usePending();
  return (
    <>
      <AccountsManager pendingText={pending.total ? describePending(pending) : ''} restart={restart} />
    </>
  );
}
