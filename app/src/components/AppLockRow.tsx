import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';
import { Text } from './AppText';
import { ChipRow } from './controls';
import { AFTER_CHOICES, Authenticator, deviceAuth, loadLock, LockSettings, saveLock } from '../lib/appLock';
import { colors, fs, sp } from '../theme';

/** Settings: turn the app lock on or off and choose how soon it locks again. Needs a screen lock or fingerprint set on the phone. */
export function AppLockRow({ auth }: { auth?: Authenticator | null }) {
  const [a] = useState(() => (auth === undefined ? deviceAuth() : auth));
  const [s, setS] = useState<LockSettings>({ on: false, afterSec: 60 });
  const [note, setNote] = useState('');
  useEffect(() => {
    loadLock().then(setS);
  }, []);
  const toggle = async (on: boolean) => {
    setNote('');
    if (!on) {
      const next = { ...s, on: false };
      setS(next);
      return saveLock(next);
    }
    if (!a) return setNote("This version of the app can't lock yet. Install the newest app.");
    const can = await a.available();
    if (can === 'no-lock') return setNote("Set a screen lock (PIN, pattern, fingerprint or face) in this phone's own settings first, then turn this on.");
    if (can === 'unsupported') return setNote("This phone can't be used to lock the app.");
    // Prove it works before turning it on, so nobody gets locked out of a lock that can't open.
    if (!(await a.authenticate('Turn on the Johnsons lock'))) return setNote('Not turned on: the phone did not confirm it was you.');
    const next = { ...s, on: true };
    setS(next);
    await saveLock(next);
  };
  return (
    <View style={{ gap: sp(8) }} testID="applock">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(8) }}>
        <Text style={{ flex: 1, fontSize: fs(17), fontWeight: '700', color: colors.text }}>Lock the app with fingerprint, face or screen lock</Text>
        <Switch value={s.on} onValueChange={toggle} accessibilityLabel="App lock" testID="applock-switch" />
      </View>
      {s.on ? (
        <>
          <Text style={{ fontSize: fs(15), color: colors.muted }}>Ask again after the app has been away for:</Text>
          <ChipRow
            options={AFTER_CHOICES.map((c) => ({ label: c.label, value: String(c.value) }))}
            value={String(s.afterSec)}
            onChange={(v) => {
              const next = { ...s, afterSec: Number(v) };
              setS(next);
              saveLock(next);
            }}
            testID="applock-after"
          />
        </>
      ) : null}
      {note ? <Text style={{ fontSize: fs(15), color: colors.muted }} testID="applock-note">{note}</Text> : null}
    </View>
  );
}
