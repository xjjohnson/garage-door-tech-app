import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text, TextInput } from './AppText';
import { Action } from './Buttons';
import { deviceSnapshots } from '../lib/dbSnapshots';
import { dbId, dbLabel, hasSavedSecret, isNotLive, KNOWN_KEY, KnownDb, knownDatabases, LIVE_KEY, liveId, secretFor, setLive, switchDatabase, switchWarning } from '../lib/dbSwitch';
import { Fetch, OdooClient, OdooError, cleanUrl, guessDb } from '../lib/odoo';
import { WRONG_KEY } from '../lib/keyHealth';
import { deviceSecrets } from '../lib/secrets';
import type { SecretStore } from '../lib/secrets';
import type { SnapshotStore } from '../lib/dbSwitch';
import { useOdoo } from '../lib/useOdoo';
import { useInvoices } from '../lib/useInvoices';
import { colors, touch, type, bw, fs, rad, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

/** Company names we have seen for each account, so the cards can show a name and not just an address. */
const NAMES_KEY = 'dbswitch/names';

async function readNames(): Promise<Record<string, string>> {
  try {
    const raw = await AsyncStorage.getItem(NAMES_KEY);
    const d = raw ? JSON.parse(raw) : {};
    return d && typeof d === 'object' ? d : {};
  } catch {
    return {};
  }
}

const host = (url: string) => cleanUrl(url).replace(/^https?:\/\//, '');
const initial = (name: string) => (name.trim()[0] || '?').toUpperCase();

interface Props {
  /** What is waiting to send, in words ("2 invoices"), or empty. */
  pendingText: string;
  restart: () => Promise<unknown>;
  fetchFn?: Fetch;
  secrets?: SecretStore;
  snapshots?: SnapshotStore;
}

type Ready = { url: string; db: string; login: string; secret: string };
type Ask = { kind: 'signOut' } | { kind: 'remove'; account: KnownDb } | null;

/**
 * Accounts: the Odoo accounts this phone has used, as cards. Tap one to switch, add another with a
 * sign-in form, sign out or forget one. Signing in is always checked first, so a wrong key changes
 * nothing; each account keeps its own copy of the phone's data (src/lib/dbSwitch.ts).
 */
export function AccountsManager({ pendingText, restart, fetchFn, secrets: givenSecrets, snapshots: givenSnaps }: Props) {
  const styles = useStyles();
  const { saved, signOut, signIn, status } = useOdoo();
  const signedOut = !!saved && status === 'signedOut';
  const { business } = useInvoices();
  const secrets = useMemo(() => givenSecrets ?? deviceSecrets(), [givenSecrets]);
  const snapshots = useMemo(() => givenSnaps ?? deviceSnapshots(), [givenSnaps]);
  const doFetch = useMemo<Fetch>(() => fetchFn ?? ((url, init) => fetch(url, init)), [fetchFn]);
  const [known, setKnown] = useState<KnownDb[]>([]);
  const [live, setLiveId] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState('');
  const [db, setDb] = useState('');
  const [login, setLogin] = useState('');
  const [secret, setSecret] = useState('');
  const [show, setShow] = useState(false);
  const [usesSaved, setUsesSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState<Ready | null>(null);
  const [ask, setAsk] = useState<Ask>(null);

  const current = saved ? dbId(saved) : null;
  const companyName = business.name || '';

  const reload = async () => {
    setKnown(await knownDatabases(AsyncStorage));
    setLiveId(await liveId(AsyncStorage));
    setNames(await readNames());
  };
  useEffect(() => {
    reload();
  }, [saved?.db, saved?.url]);

  // Remember the company name of the account we're in, for its card and for later.
  useEffect(() => {
    if (!current || !companyName) return;
    readNames().then((n) => {
      if (n[current] === companyName) return;
      const next = { ...n, [current]: companyName };
      AsyncStorage.setItem(NAMES_KEY, JSON.stringify(next)).then(() => setNames(next));
    });
  }, [current, companyName]);

  const accounts: KnownDb[] = saved && !known.some((k) => k.id === current) ? [{ ...saved, id: current as string, lastUsed: 0 }, ...known] : known;
  const nameOf = (k: KnownDb) => (k.id === current && companyName) || names[k.id] || host(k.url);
  const tagOf = (k: KnownDb) => (live ? (live === k.id ? 'LIVE' : 'TEST COPY') : '');

  const resetForm = () => {
    setUrl('');
    setDb('');
    setLogin('');
    setSecret('');
    setShow(false);
    setUsesSaved(false);
    setReady(null);
    setError(null);
  };

  const startAdd = () => {
    resetForm();
    setAsk(null);
    setAdding(true);
  };

  /** Run the sign-in check for a target. Nothing on the phone changes until the person confirms. */
  const check = async (target: { url: string; db: string; login: string }, key: string, fromSaved = false) => {
    setBusy(true);
    setError(null);
    try {
      await OdooClient.signIn(doFetch, target, key);
      setReady({ ...target, secret: key });
    } catch (e) {
      setReady(null);
      if (fromSaved && e instanceof OdooError && e.kind === 'login' && e.message === WRONG_KEY) {
        // The key kept on this phone no longer works: forget it and say so, instead of calling it saved.
        await secrets.remove(secretFor(dbId(target))).catch(() => undefined);
        setUsesSaved(false);
        setError('The key saved on this phone no longer works. Type a new API key.');
      } else setError(e instanceof OdooError ? e.message : "Couldn't sign in to that account. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  };

  const tapAccount = async (k: KnownDb) => {
    if (k.id === current && !signedOut) return;
    setAsk(null);
    setAdding(true);
    setUrl(k.url);
    setDb(k.db);
    setLogin(k.login);
    setSecret('');
    setShow(false);
    setReady(null);
    setError(null);
    const has = await hasSavedSecret(secrets, k);
    setUsesSaved(has);
    if (has) {
      const key = (await secrets.get(secretFor(dbId(k)))) ?? '';
      if (key) await check({ url: k.url, db: k.db, login: k.login }, key, true);
    }
  };

  const submit = async () => {
    setError(null);
    const target = { url: cleanUrl(url), db: (db.trim() || guessDb(url)).trim(), login: login.trim() };
    if (!url.trim()) return setError('Type the web address you use to open Odoo.');
    if (!target.login) return setError('Type the email you sign in with.');
    const same = !!saved && dbId(saved) === dbId(target);
    if (same && !signedOut) return setError('You are already signed in to that account.');
    const key = secret || (usesSaved ? ((await secrets.get(secretFor(dbId(target)))) ?? '') : '');
    if (!key) return setError('Type your API key or password.');
    if (same) {
      // Signing back in to the account this phone is already on: no switch, no restart.
      setBusy(true);
      const ok = await signIn(target, key);
      setBusy(false);
      if (ok) {
        resetForm();
        setAdding(false);
      } else setError("That didn't work. Check your key and try again. Nothing was changed.");
      return;
    }
    await check(target, key, !secret && usesSaved);
  };

  const doSwitch = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await switchDatabase({ storage: AsyncStorage, snapshots, secrets }, saved, ready, ready.secret);
      await restart();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't switch. Nothing was sent anywhere.");
      setBusy(false);
    }
  };

  /** Forget an account this phone isn't using: its saved key and its place in the list. Its data stays on the phone. */
  const doRemove = async (k: KnownDb) => {
    await AsyncStorage.setItem(KNOWN_KEY, JSON.stringify(known.filter((x) => x.id !== k.id)));
    if (live === k.id) await AsyncStorage.removeItem(LIVE_KEY);
    setAsk(null);
    await reload();
    await secrets.remove(secretFor(k.id)).catch(() => undefined);
  };

  const field = (set: (v: string) => void) => (v: string) => {
    set(v);
    setReady(null);
    setError(null);
  };

  return (
    <View style={styles.stack} testID="accounts-manager">
      <Text style={styles.intro}>Tap an account to switch to it. Each one keeps its own jobs and customers on this phone.</Text>

      {!accounts.length ? (
        <View style={styles.card} testID="accounts-empty">
          <Text style={styles.name}>No account yet</Text>
          <Text style={styles.meta}>Add your Odoo account to get started.</Text>
        </View>
      ) : null}

      {accounts.map((k) => {
        const active = k.id === current;
        const tag = tagOf(k);
        return (
          <View key={k.id} style={[styles.card, active && styles.cardActive]} testID={`account-card-${k.db}`}>
            <Pressable onPress={() => tapAccount(k)} disabled={active && !signedOut} accessibilityRole="button" accessibilityLabel={`${nameOf(k)}, ${active ? (signedOut ? 'signed out, tap to sign in' : 'signed in now') : 'tap to switch'}`} style={styles.row} testID={`account-tap-${k.db}`}>
              <View style={[styles.avatar, active && styles.avatarActive]}>
                <Text style={styles.avatarText}>{initial(nameOf(k))}</Text>
              </View>
              <View style={styles.grow}>
                <Text style={styles.name}>{nameOf(k)}</Text>
                {k.login ? <Text style={styles.meta}>{k.login}</Text> : null}
                <Text style={styles.meta}>{host(k.url)}</Text>
                <View style={styles.badges}>
                  {active ? (
                    <View style={[styles.pill, signedOut ? styles.pillWarn : styles.pillOk]} testID="account-active">
                      <Text style={[styles.pillText, signedOut ? styles.pillWarnText : styles.pillOkText]}>{signedOut ? 'Signed out. Tap to sign in' : '● Active'}</Text>
                    </View>
                  ) : null}
                  {tag === 'TEST COPY' ? (
                    <View style={[styles.pill, styles.pillWarn]} testID={`account-test-${k.db}`}>
                      <Text style={[styles.pillText, styles.pillWarnText]}>TEST COPY</Text>
                    </View>
                  ) : null}
                  {tag === 'LIVE' ? (
                    <View style={styles.pill}>
                      <Text style={styles.pillText}>LIVE</Text>
                    </View>
                  ) : null}
                </View>
              </View>
              {!active || signedOut ? <Text style={styles.chev}>›</Text> : null}
            </Pressable>
            {active && status === 'signedIn' && (!live || isNotLive(live, saved)) ? (
              <Action label={isNotLive(live, saved) ? 'This is my real (live) account' : 'Mark as my real (live) account'} onPress={() => saved && setLive(AsyncStorage, saved).then(reload)} testID="account-mark-live" />
            ) : null}
            <View style={styles.links}>
              {active && status === 'signedIn' ? (
                <Pressable onPress={() => setAsk({ kind: 'signOut' })} accessibilityRole="button" testID="account-signout">
                  <Text style={styles.link}>Sign out</Text>
                </Pressable>
              ) : null}
              {!active ? (
                <Pressable onPress={() => setAsk({ kind: 'remove', account: k })} accessibilityRole="button" accessibilityLabel={`Remove ${nameOf(k)}`} testID={`account-remove-${k.db}`}>
                  <Text style={styles.link}>Remove</Text>
                </Pressable>
              ) : null}
            </View>
            {ask && ((ask.kind === 'signOut' && active) || (ask.kind === 'remove' && ask.account.id === k.id)) ? (
              <View style={styles.confirm} testID="account-ask">
                <Text style={styles.body}>
                  {ask.kind === 'signOut'
                    ? 'Sign out of this account? Everything stays on this phone, including anything not sent yet. Signing back in picks up where you left off.'
                    : "Remove this account from the list? Its saved key is deleted. Anything on this phone for it is kept, and comes back if you add the account again."}
                </Text>
                <Action
                  label={ask.kind === 'signOut' ? 'Yes, sign out' : 'Yes, remove it'}
                  primary
                  onPress={() => {
                    if (ask.kind === 'signOut') {
                      signOut();
                      setAsk(null);
                    } else doRemove(ask.account);
                  }}
                  testID="account-ask-yes"
                />
                <Action label="Cancel" onPress={() => setAsk(null)} testID="account-ask-no" />
              </View>
            ) : null}
          </View>
        );
      })}

      {!adding ? (
        <Pressable onPress={startAdd} accessibilityRole="button" style={styles.addCard} testID="account-add">
          <Text style={styles.addPlus}>＋</Text>
          <Text style={styles.addText}>Add an account</Text>
        </Pressable>
      ) : (
        <View style={styles.card} testID="account-form">
          <Text style={styles.name}>Add an account</Text>
          <Text style={styles.meta}>Sign in to another Odoo account, like a test copy or a second company. The one you use now stays saved.</Text>
          <Field
            label="Odoo web address"
            hint="The address you use to open Odoo in a browser."
            value={url}
            onChange={(v) => {
              field(setUrl)(v);
              if (!db) setDb(guessDb(v));
            }}
            placeholder="yourcompany.odoo.com"
            keyboard="url"
            testID="account-url"
          />
          <Field label="Database name" hint="For yourcompany.odoo.com it is usually yourcompany. For a test copy, use the copy's name." value={db} onChange={field(setDb)} placeholder="yourcompany" testID="account-db" />
          <Field label="Email" value={login} onChange={field(setLogin)} placeholder="you@yourcompany.com" keyboard="email-address" testID="account-login" />
          <Field
            label={usesSaved ? 'API key or password (saved, leave empty to use it)' : 'API key or password'}
            hint="In Odoo: your name, My Preferences, Account Security, New API Key."
            value={secret}
            onChange={field(setSecret)}
            placeholder="Your API key"
            secure={!show}
            toggle={{ shown: show, onPress: () => setShow((s) => !s) }}
            testID="account-secret"
          />
          {error ? (
            <Text style={styles.error} testID="account-error" accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : null}
          {ready ? (
            <View style={styles.confirm} testID="account-confirm">
              <Text style={styles.body}>{`Signed in to ${dbLabel(ready)}. ${switchWarning(pendingText, saved, ready)} The app restarts to switch.`}</Text>
              <Action label={busy ? 'Switching...' : 'Yes, switch'} primary disabled={busy} onPress={doSwitch} testID="account-go" />
              <Action label="Cancel" onPress={() => setReady(null)} testID="account-cancel-confirm" />
            </View>
          ) : (
            <>
              <Action label={busy ? 'Signing in...' : 'Sign in'} primary disabled={busy} onPress={submit} testID="account-check" />
              <Action
                label="Cancel"
                onPress={() => {
                  resetForm();
                  setAdding(false);
                }}
                testID="account-cancel"
              />
            </>
          )}
        </View>
      )}
      <Text style={styles.small}>Switching signs you in first. If the sign-in fails, nothing changes. Anything not sent yet stays with the account it was made for.</Text>
    </View>
  );
}

function Field({ label, hint, value, onChange, placeholder, keyboard, secure, toggle, testID }: { label: string; hint?: string; value: string; onChange: (v: string) => void; placeholder: string; keyboard?: 'url' | 'email-address'; secure?: boolean; toggle?: { shown: boolean; onPress: () => void }; testID: string }) {
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.inputRow}>
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          keyboardType={keyboard ?? 'default'}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry={secure}
          accessibilityLabel={label}
          testID={testID}
          style={styles.input}
        />
        {toggle ? (
          <Pressable onPress={toggle.onPress} accessibilityRole="button" accessibilityLabel={toggle.shown ? 'Hide key' : 'Show key'} style={styles.showBtn} testID={`${testID}-show`}>
            <Text style={styles.link}>{toggle.shown ? 'Hide' : 'Show'}</Text>
          </Pressable>
        ) : null}
      </View>
      {hint ? <Text style={styles.small}>{hint}</Text> : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(12) },
  intro: { color: colors.muted, fontSize: fs(15) },
  card: { borderRadius: rad(16), borderWidth: bw(1.5), borderColor: colors.border, backgroundColor: colors.card, padding: sp(14), gap: sp(10) },
  cardActive: { borderColor: colors.ok, borderWidth: bw(2.5) },
  row: { flexDirection: 'row', alignItems: 'center', gap: sp(12) },
  grow: { flex: 1, gap: sp(2) },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  avatarActive: { backgroundColor: '#002D04' },
  avatarText: { color: '#FFFFFF', fontSize: fs(22), fontWeight: '800' },
  name: { fontSize: type.value, fontWeight: '800', color: colors.text },
  meta: { fontSize: fs(15), color: colors.muted },
  small: { fontSize: fs(14), color: colors.muted },
  body: { fontSize: fs(16), color: colors.text, lineHeight: fs(22) },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: sp(6), marginTop: sp(4) },
  pill: { paddingHorizontal: sp(10), paddingVertical: sp(3), borderRadius: 99, backgroundColor: colors.border },
  pillText: { fontSize: fs(12), fontWeight: '800', color: colors.text, letterSpacing: 0.4 },
  pillOk: { backgroundColor: colors.ok },
  pillOkText: { color: colors.onSelected },
  pillWarn: { backgroundColor: colors.warnBg },
  pillWarnText: { color: colors.warn },
  chev: { fontSize: fs(28), color: colors.muted },
  links: { flexDirection: 'row', gap: sp(20) },
  link: { fontSize: fs(16), fontWeight: '800', color: colors.stop, paddingVertical: sp(6) },
  confirm: { borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.warn, backgroundColor: colors.warnBg, padding: sp(12), gap: sp(8) },
  addCard: { minHeight: touch.min, borderRadius: rad(16), borderWidth: bw(1.5), borderStyle: 'dashed', borderColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: sp(8), padding: sp(14) },
  addPlus: { fontSize: fs(22), color: colors.text },
  addText: { fontSize: type.body, fontWeight: '800', color: colors.text },
  field: { gap: sp(4) },
  label: { fontSize: type.label, fontWeight: '800', color: colors.text },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: sp(8) },
  input: { flex: 1, minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(14), fontSize: type.body, fontWeight: '700', color: colors.text, backgroundColor: colors.card },
  showBtn: { minHeight: touch.min, justifyContent: 'center', paddingHorizontal: sp(6) },
  error: { fontSize: type.body, fontWeight: '800', color: colors.stop },
}));
