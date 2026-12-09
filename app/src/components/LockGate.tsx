/**
 * Covers the whole app while it is locked (App lock in Settings). Asks the phone
 * for the fingerprint, face or screen lock as soon as it appears, and has a
 * button to ask again. Shows nothing when the lock is off.
 */
import { useEffect } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from './AppText';
import { Authenticator } from '../lib/appLock';
import { useAppLock } from '../lib/useAppLock';

export function LockGate({ auth }: { auth?: Authenticator | null }) {
  const { locked, busy, unlock } = useAppLock(auth);
  useEffect(() => {
    if (locked) unlock();
    // Ask once each time it locks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locked]);
  if (!locked) return null;
  return (
    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#002D04', alignItems: 'center', justifyContent: 'center', gap: 20, padding: 24, zIndex: 1000, elevation: 1000 }} testID="lock-gate" accessibilityViewIsModal>
      <Text style={{ color: '#FFFFFF', fontSize: 26, fontWeight: '800' }}>Johnsons is locked</Text>
      <Pressable onPress={unlock} disabled={busy} accessibilityRole="button" testID="lock-unlock" style={{ backgroundColor: '#FFFFFF', paddingVertical: 14, paddingHorizontal: 32, borderRadius: 14, opacity: busy ? 0.6 : 1 }}>
        <Text style={{ color: '#002D04', fontSize: 18, fontWeight: '800' }}>{busy ? 'Checking...' : 'Unlock'}</Text>
      </Pressable>
    </View>
  );
}
