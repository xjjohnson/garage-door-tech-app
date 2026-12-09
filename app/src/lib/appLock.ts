/**
 * App lock: ask for the phone's fingerprint, face or screen lock before the
 * app opens, and again after it has been in the background for a while. Off by
 * default; turned on in Settings. The phone's own passcode is the fallback, and
 * with no screen lock set on the phone the switch stays off. Kept free of React.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export const LOCK_KEY = 'applock/v1';

export interface LockSettings {
  on: boolean;
  /** How long the app may sit in the background before it locks again, in seconds (0 = every time). */
  afterSec: number;
}

export const DEFAULT_LOCK: LockSettings = { on: false, afterSec: 60 };
export const AFTER_CHOICES = [
  { label: 'Right away', value: 0 },
  { label: '1 minute', value: 60 },
  { label: '5 minutes', value: 300 },
] as const;

export function parseLock(raw: string | null): LockSettings {
  try {
    const d = raw ? JSON.parse(raw) : null;
    const after = AFTER_CHOICES.some((c) => c.value === d?.afterSec) ? d.afterSec : DEFAULT_LOCK.afterSec;
    return { on: d?.on === true, afterSec: after };
  } catch {
    return DEFAULT_LOCK;
  }
}

let current: LockSettings = DEFAULT_LOCK;
const watchers = new Set<() => void>();

export const lockSettings = () => current;

export function onLockSettings(fn: () => void): () => void {
  watchers.add(fn);
  return () => {
    watchers.delete(fn);
  };
}

export async function loadLock(): Promise<LockSettings> {
  current = parseLock(await AsyncStorage.getItem(LOCK_KEY).catch(() => null));
  watchers.forEach((w) => w());
  return current;
}

export async function saveLock(next: LockSettings): Promise<void> {
  current = next;
  await AsyncStorage.setItem(LOCK_KEY, JSON.stringify(next)).catch(() => undefined);
  watchers.forEach((w) => w());
}

/** True when the app was left long enough ago that it must ask again. Never when it wasn't left, or the lock is off. */
export function shouldLock(s: LockSettings, leftAt: number | null, now: number): boolean {
  return s.on && leftAt !== null && now - leftAt >= s.afterSec * 1000;
}

export type Availability = 'ok' | 'no-lock' | 'unsupported';

/** What the phone can do, passed in so tests fake it. */
export interface Authenticator {
  available(): Promise<Availability>;
  authenticate(prompt: string): Promise<boolean>;
}

/** The phone's fingerprint, face or screen lock; null where the native module isn't in the app (older APK, web). */
export function deviceAuth(): Authenticator | null {
  let la: typeof import('expo-local-authentication');
  try {
    la = require('expo-local-authentication');
    if (typeof la.authenticateAsync !== 'function') return null;
  } catch {
    return null;
  }
  return {
    async available() {
      try {
        return (await la.getEnrolledLevelAsync()) === la.SecurityLevel.NONE ? 'no-lock' : 'ok';
      } catch {
        return 'unsupported';
      }
    },
    async authenticate(prompt) {
      try {
        const r = await la.authenticateAsync({ promptMessage: prompt, disableDeviceFallback: false });
        return r.success === true;
      } catch {
        return false;
      }
    },
  };
}
