import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Fetch, ODOO_STORAGE_KEY, OdooClient, OdooError, OdooLogin } from './odoo';
import { loadFeatureFlags } from './featureFlags';
import { loadAddon } from './addonStatus';
import { unregisterPush } from './push';
import { loadIndustry } from './industry';
import { resetPaymentAccess } from './odooPayments';
import { claimIfUnowned, dataMatches, dbId, resumeSwitch, SECRET_KEY, secretFor } from './dbSwitch';
import { deviceSnapshots } from './dbSnapshots';
import { resumeKey } from './keyHealth';
import { requestSyncNow } from './syncNow';
import { deviceSecrets, SecretStore } from './secrets';

const WRONG_DB = 'The data on this phone belongs to a different Odoo database. Use Developer > Switch database, so nothing is sent to the wrong one.';

type Status = 'loading' | 'signedOut' | 'signingIn' | 'signedIn';

interface OdooApi {
  status: Status;
  client: OdooClient | null;
  /** The last sign-in details, to fill the form. */
  saved: OdooLogin | null;
  error: string | null;
  signIn: (login: OdooLogin, secret: string) => Promise<boolean>;
  signOut: () => void;
  /** Signs in again with the saved key, to re-read what this account can do. False if there's no saved key or Odoo said no. */
  refresh: () => Promise<boolean>;
}

const Ctx = createContext<OdooApi | null>(null);

function parseLogin(raw: string | null): OdooLogin | null {
  try {
    const d = raw ? JSON.parse(raw) : null;
    if (d && typeof d.url === 'string' && typeof d.db === 'string' && typeof d.login === 'string') return { url: d.url, db: d.db, login: d.login };
  } catch {
    // Ignore a damaged entry.
  }
  return null;
}

/** The Odoo sign-in for team jobs. Signs in again on its own when the app opens, if a key was saved. */
export function OdooProvider({ children, fetchFn, secrets: givenSecrets }: { children: ReactNode; fetchFn?: Fetch; secrets?: SecretStore }) {
  const secrets = useMemo(() => givenSecrets ?? deviceSecrets(), [givenSecrets]);
  const doFetch = useMemo<Fetch>(() => fetchFn ?? ((url, init) => fetch(url, init)), [fetchFn]);
  const [status, setStatus] = useState<Status>('loading');
  const [client, setClient] = useState<OdooClient | null>(null);
  const [saved, setSaved] = useState<OdooLogin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef(0);

  const signIn = useCallback(
    async (login: OdooLogin, secret: string) => {
      const n = ++attempt.current;
      setStatus('signingIn');
      setError(null);
      // Data made for one database is never sent to another: a different one goes through Switch database.
      if (!(await dataMatches(AsyncStorage, login))) {
        setClient(null);
        setStatus('signedOut');
        setError(WRONG_DB);
        return false;
      }
      try {
        const c = await OdooClient.signIn(doFetch, login, secret);
        if (n !== attempt.current) return false;
        const keep: OdooLogin = { url: c.session.url, db: c.session.db, login: c.session.login };
        setSaved(keep);
        setClient(c);
        resetPaymentAccess();
        setStatus('signedIn');
        // If the syncs were waiting on a dead key, let them go again and run a pass now.
        if (resumeKey()) requestSyncNow().catch(() => undefined);
        claimIfUnowned(AsyncStorage, keep);
        AsyncStorage.setItem(ODOO_STORAGE_KEY, JSON.stringify(keep)).catch(() => undefined);
        await secrets.set(SECRET_KEY, secret);
        // Keep this account's own copy fresh too, so the Accounts screen never offers an old key.
        await secrets.set(secretFor(dbId(keep)), secret);
        return true;
      } catch (e) {
        if (n !== attempt.current) return false;
        setClient(null);
        setStatus('signedOut');
        setError(e instanceof OdooError ? e.message : "Couldn't sign in to Odoo.");
        return false;
      }
    },
    [doFetch, secrets],
  );

  useEffect(() => {
    let alive = true;
    loadFeatureFlags().catch(() => undefined);
    loadIndustry().catch(() => undefined);
    loadAddon().catch(() => undefined);
    (async () => {
      // Finish a database switch the app was closed in the middle of, before anything reads the phone's data.
      await resumeSwitch({ storage: AsyncStorage, snapshots: deviceSnapshots(), secrets }).catch(() => false);
      const login = parseLogin(await AsyncStorage.getItem(ODOO_STORAGE_KEY).catch(() => null));
      if (!alive) return;
      setSaved(login);
      // The keystore can fail to answer for a moment right after the app restarts; ask a few times before giving up (the password is never cleared here).
      let secret = login ? await secrets.get(SECRET_KEY) : null;
      for (let i = 0; login && !secret && alive && i < 3; i++) {
        await new Promise((r) => setTimeout(r, 250));
        secret = await secrets.get(SECRET_KEY);
      }
      if (!alive) return;
      if (login && secret) await signIn(login, secret);
      else setStatus('signedOut');
    })();
    return () => {
      alive = false;
    };
  }, [secrets, signIn]);

  const clientRef = useRef<OdooClient | null>(null);
  clientRef.current = client;

  const signOut = useCallback(() => {
    // Give this phone's push address back first, so the next person on it doesn't get this person's alerts.
    if (clientRef.current) unregisterPush(clientRef.current).catch(() => undefined);
    attempt.current++;
    resumeKey();
    setClient(null);
    setStatus('signedOut');
    setError(null);
    secrets.remove(SECRET_KEY);
  }, [secrets]);

  const refresh = useCallback(async () => {
    const secret = saved ? await secrets.get(SECRET_KEY) : null;
    if (!saved || !secret) return false;
    return signIn(saved, secret);
  }, [saved, secrets, signIn]);

  const api = useMemo(() => ({ status, client, saved, error, signIn, signOut, refresh }), [status, client, saved, error, signIn, signOut, refresh]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/** The Odoo sign-in where there is one above; null in a bare component (some tests). */
export function useOdooIfAny(): OdooApi | null {
  return useContext(Ctx);
}

export function useOdoo(): OdooApi {
  const api = useContext(Ctx);
  if (!api) throw new Error('useOdoo needs an OdooProvider above it');
  return api;
}
