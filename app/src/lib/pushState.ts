/** What push is doing on this phone right now, for the Settings line. Kept free of React except the hook. */
import { useSyncExternalStore } from 'react';
import type { PushState } from './push';

let state: PushState | null = null;
const listeners = new Set<() => void>();

export const getPushState = (): PushState | null => state;
export function setPushState(next: PushState | null) {
  state = next;
  listeners.forEach((l) => l());
}
export function usePushState(): PushState | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getPushState,
    getPushState,
  );
}

export const PUSH_LINE: Record<PushState, string> = {
  on: 'On. This phone gets alerts from Odoo.',
  off: 'Off on this phone.',
  denied: 'Notifications are turned off for this app in your phone settings.',
  'no-addon': 'Your Odoo has no push yet (needs the FS Crew add-on with push switched on).',
  unsupported: "This build or phone can't get push alerts.",
  error: "Couldn't reach Odoo to sign this phone up. It tries again when you open the app.",
};
