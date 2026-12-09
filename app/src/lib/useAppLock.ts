import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { Authenticator, deviceAuth, loadLock, lockSettings, onLockSettings, shouldLock } from './appLock';

/**
 * Whether the app is locked right now. Locked on opening when the lock is on, and again after the app has been in
 * the background for the chosen time. `unlock` asks the phone; it stays locked if that fails or is cancelled.
 */
export function useAppLock(auth: Authenticator | null = deviceAuth(), now: () => number = Date.now) {
  const [loaded, setLoaded] = useState(false);
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const leftAt = useRef<number | null>(null);
  const authRef = useRef(auth);
  authRef.current = auth;

  useEffect(() => {
    let alive = true;
    loadLock().then((s) => {
      if (!alive) return;
      setLocked(s.on && !!authRef.current);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Turned off in Settings: unlock. (Turning it on never locks the screen being used.)
  useEffect(() => onLockSettings(() => !lockSettings().on && setLocked(false)), []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') leftAt.current = now();
      else if (next === 'active') {
        if (authRef.current && shouldLock(lockSettings(), leftAt.current, now())) setLocked(true);
        leftAt.current = null;
      }
    });
    return () => sub.remove();
  }, [now]);

  const unlock = useCallback(async () => {
    const a = authRef.current;
    if (!a || busy) return;
    setBusy(true);
    const ok = await a.authenticate('Unlock Johnsons');
    setBusy(false);
    if (ok) setLocked(false);
  }, [busy]);

  return { loaded, locked, busy, unlock };
}
