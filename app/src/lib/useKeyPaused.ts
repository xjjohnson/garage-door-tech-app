import { useEffect, useState } from 'react';
import { keyPaused, onKeyHealth } from './keyHealth';

/** True while Odoo has refused the saved key twice in a row and the syncs are waiting. */
export function useKeyPaused(): boolean {
  const [paused, setPaused] = useState(keyPaused());
  useEffect(() => {
    setPaused(keyPaused());
    return onKeyHealth(() => setPaused(keyPaused()));
  }, []);
  return paused;
}
