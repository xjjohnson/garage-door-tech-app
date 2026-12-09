import { AppLockRow } from '../components/AppLockRow';
import { router } from 'expo-router';
import * as Updates from 'expo-updates';
import { useEffect, useRef, useState } from 'react';
import { repaintRestart } from '../lib/useColorSchemeReload';
import { Appearance, Pressable, View } from 'react-native';
import { Text } from '../components/AppText';
import { Segmented } from '../components/controls';
import { Caption, IconRow, RowGroup } from '../components/ToolRows';
import { BUILD_INFO, UPDATE_CHANNEL } from '../lib/appVersion';
import { checkAndFetchOta, OtaApi, OtaCheck } from '../lib/otaUpdate';
import { loadShareLocation, saveShareLocation } from '../lib/locationPref';
import { loadThemePref, saveThemePref, ThemePref } from '../lib/themePref';
import { useInvoices } from '../lib/useInvoices';
import { useDepartments, useOwner } from '../lib/useDepartments';
import { useOdoo } from '../lib/useOdoo';
import { deviceNotifications, loadPushPref, PushDevice, savePushPref, sendTestPush, syncPush } from '../lib/push';
import { PUSH_LINE, setPushState, usePushState } from '../lib/pushState';
import { colors, look as drawnLook, themeDef, scheme, touch, type, bw, fs, rad, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

interface Props {
  /** expo-updates; tests pass a fake. */
  api?: OtaApi;
  restart?: () => Promise<unknown>;
  buildInfo?: string;
  channel?: string | null;
  /** The phone's notification system; tests pass a fake. Left out, the real one (Johnsons build on an Android phone only). */
  pushDevice?: PushDevice | null;
}

const CHECK_NOTE: Record<OtaCheck, string> = {
  off: 'Updates are off in this build (Expo Go or a test build).',
  current: 'You have the latest.',
  ready: 'Update downloaded. Restart to use it. Your inputs stay.',
  unknown: "Couldn't reach the update server. Check your signal and try again.",
};

/**
 * The setup behind the app, in one place: what version is running and a
 * manual update check, the business details on invoices, the Odoo sign-in
 * for team jobs, and backups. Day-to-day buttons stay on Jobs.
 */
export function SettingsScreen({ api = Updates, restart = () => Updates.reloadAsync(), buildInfo = BUILD_INFO, channel = UPDATE_CHANNEL, pushDevice }: Props) {
  const styles = useStyles();
  const { access } = useDepartments();
  const { business } = useInvoices();
  const odoo = useOdoo();
  const { owner } = useOwner();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<OtaCheck | null>(null);
  const [restartFailed, setRestartFailed] = useState(false);
  // Seven taps on the version opens the hidden Developer screen.
  const taps = useRef<number[]>([]);
  const tapVersion = () => {
    const now = Date.now();
    taps.current = [...taps.current.filter((t) => now - t < 4000), now];
    if (taps.current.length >= 7) {
      taps.current = [];
      router.push('/developer');
    }
  };

  const push = useRef<PushDevice | null | undefined>(pushDevice);
  if (push.current === undefined) push.current = deviceNotifications();
  const pushState = usePushState();
  const [pushOn, setPushOn] = useState(true);
  const [pushNote, setPushNote] = useState('');
  const [pushBusy, setPushBusy] = useState(false);
  useEffect(() => {
    loadPushPref().then(setPushOn);
  }, []);
  const choosePush = async (on: boolean) => {
    setPushOn(on);
    await savePushPref(on);
    if (odoo.client) setPushState(await syncPush(odoo.client, push.current ?? null, { ask: true }));
  };
  const testPush = async () => {
    setPushBusy(true);
    setPushNote('');
    const r = await sendTestPush(odoo.client, push.current ?? null).catch(() => ({ text: "Couldn't send a test." }));
    setPushNote(r.text);
    setPushBusy(false);
  };

  const [shareLocation, setShareLocation] = useState(true);
  useEffect(() => {
    loadShareLocation().then(setShareLocation);
  }, []);
  const [themePref, setThemePref] = useState<ThemePref>('match');
  useEffect(() => {
    loadThemePref().then(setThemePref);
  }, []);
  const chooseTheme = async (pref: ThemePref) => {
    setThemePref(pref);
    await saveThemePref(pref);
    // Screens draw their colors once, so restart the app's JS to repaint.
    const now = Appearance.getColorScheme() === 'dark' ? 'dark' : 'light';
    if (now !== scheme) repaintRestart(now, restart).catch(() => undefined);
  };

  const check = async () => {
    setChecking(true);
    setResult(await checkAndFetchOta(api));
    setChecking(false);
  };

  const signedIn = odoo.status === 'signedIn' && odoo.client;
  const odooLine = odoo.status === 'loading' || odoo.status === 'signingIn'
    ? 'Checking your sign-in...'
    : signedIn
      ? `Signed in as ${odoo.client!.session.name || odoo.client!.session.login} at ${odoo.client!.session.url}`
      : odoo.saved
        ? `Signed out. Last used ${odoo.saved.url}`
        : 'Not set up';

  const who = signedIn ? odoo.client!.session.name || odoo.client!.session.login : '';
  return (
    <View style={styles.wrap}>
      <RowGroup>
        <IconRow
          icon="users"
          label={signedIn ? business.name || who : 'Sign in to Odoo'}
          detail={signedIn ? `Signed in as ${who}. Tap for your profile` : odooLine}
          href={signedIn ? '/profile' : '/team'}
          testID="settings-odoo"
          last
        />
      </RowGroup>

      {owner ? (
        <>
      <Caption>Setup (owner)</Caption>
      <RowGroup>
        <IconRow icon="gear" label="Management" detail={business.name ? `${business.name}, job types, quote templates, parts, prices, texts and checklists, saved to Odoo` : 'Your business, job types, quote templates, parts, prices, texts and checklists, saved to Odoo'} href="/management" testID="settings-management" last />
      </RowGroup>
        </>
      ) : null}

      <Caption>Location</Caption>
      <Segmented<'on' | 'off'>
        testID="settings-share-location"
        options={[{ value: 'on', label: 'Share while clocked in' }, { value: 'off', label: 'Off' }]}
        value={shareLocation ? 'on' : 'off'}
        onChange={(v) => {
          setShareLocation(v === 'on');
          saveShareLocation(v === 'on');
        }}
      />
      <Text style={styles.shareNote}>While you are clocked in and the app is open, your position goes to your own Odoo so the dispatcher can see where your truck is. Nothing is sent anywhere else.</Text>

      {push.current ? (
        <>
          <Caption>Alerts</Caption>
          <Segmented<'on' | 'off'>
            testID="settings-push"
            options={[{ value: 'on', label: 'Job alerts on' }, { value: 'off', label: 'Off' }]}
            value={pushOn ? 'on' : 'off'}
            onChange={(v) => choosePush(v === 'on')}
          />
          <Text style={styles.shareNote} testID="settings-push-note">{pushState ? PUSH_LINE[pushState] : 'Alerts from Odoo, such as a new job given to you, show on this phone.'}</Text>
          <Action label={pushBusy ? 'Sending...' : 'Send a test notification to this phone'} disabled={pushBusy} onPress={testPush} testID="settings-push-test" />
          {pushNote ? <Text style={styles.note} testID="settings-push-result" accessibilityLiveRegion="polite">{pushNote}</Text> : null}
        </>
      ) : null}

      <Caption>Appearance</Caption>
      <Segmented<ThemePref>
        testID="settings-theme"
        options={[{ value: 'match', label: 'Match phone' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]}
        value={themePref}
        onChange={chooseTheme}
      />

      <Text style={styles.shareNote}>The look of every screen is set by your role. People with more than one role switch with the role button at the top left of Home.</Text>
      <Text style={styles.shareNote}>The app color is set by the owner under Management, then Colors.</Text>

      <Caption>This phone</Caption>
      <AppLockRow />
      <RowGroup>
        <IconRow icon="users" label="Accounts" detail="Switch between Odoo accounts, like a test copy and live" href="/accounts" testID="settings-accounts" />
        <IconRow icon="book" label="Back up or restore" detail="Save everything to a file, or read one back" href="/backup" testID="settings-backup" last />
      </RowGroup>

      <Caption>About this app</Caption>
      <Pressable onPress={tapVersion} accessibilityRole="text" style={styles.card} testID="settings-version">
        <Text style={styles.value} testID="build-info">
          {buildInfo}
        </Text>
        {owner ? <Text style={styles.meta}>Update channel: {channel ?? 'none (development)'}</Text> : null}
      </Pressable>
      <Action label={checking ? 'Checking...' : 'Check for update'} disabled={checking} onPress={check} testID="settings-check-update" />
      {result ? (
        <Text style={styles.note} testID="settings-update-note" accessibilityLiveRegion="polite">
          {restartFailed ? "Couldn't restart. Close and reopen the app to use it." : CHECK_NOTE[result]}
        </Text>
      ) : null}
      {result === 'ready' ? (
        <Action label="Restart now" primary onPress={() => restart().catch(() => setRestartFailed(true))} testID="settings-restart" />
      ) : null}
    </View>
  );
}

function Action({ label, onPress, primary, disabled, testID }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean; testID?: string }) {
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      testID={testID}
      style={({ pressed }) => [styles.button, primary && styles.primary, pressed && styles.pressed]}
    >
      <Text style={[styles.buttonText, primary && styles.primaryText]}>{label}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles(() => ({
  wrap: { gap: sp(12) },
  card: { borderWidth: bw(1.5), borderColor: colors.border, borderRadius: rad(12), padding: sp(12), backgroundColor: colors.card, gap: sp(4) },
  themeCard: { padding: sp(12), gap: sp(2), borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.line, backgroundColor: colors.card },
  themeCardOn: { borderColor: colors.selected, backgroundColor: colors.info },
  themePressed: { opacity: 0.85 },
  themeTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  themeName: { fontSize: type.body, fontWeight: '800', color: colors.text },
  themeWho: { fontSize: fs(15), fontWeight: '800', color: colors.selected },
  swatch: { flexDirection: 'row', gap: sp(4) },
  dot: { width: 16, height: 16, borderRadius: 8, borderWidth: 1, borderColor: colors.line },
  shareNote: { fontSize: fs(15), fontWeight: '600', color: colors.muted, lineHeight: fs(21) },
  value: { fontSize: type.body, fontWeight: '800', color: colors.text },
  meta: { fontSize: fs(16), fontWeight: '600', color: colors.muted },
  note: { fontSize: type.body, fontWeight: '700', color: colors.text },
  button: { minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: sp(12), backgroundColor: colors.card },
  primary: { backgroundColor: colors.selected },
  primaryText: { color: colors.onSelected },
  pressed: { backgroundColor: colors.info },
  buttonText: { fontSize: type.body, fontWeight: '800', color: colors.text },
}));
