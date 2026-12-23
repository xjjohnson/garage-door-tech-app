/**
 * One strip across the top while Odoo no longer accepts the saved key. The
 * syncs are paused and nothing queued is lost; the button asks for a new key.
 */
import { useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from './AppText';
import { PAUSED_MESSAGE } from '../lib/keyHealth';
import { useKeyPaused } from '../lib/useKeyPaused';
import { colors, fs, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

export function KeyBanner() {
  const styles = useStyles();
  const paused = useKeyPaused();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  if (!paused) return null;
  return (
    <View style={[styles.wrap, { paddingTop: insets.top + sp(3) }]} testID="key-banner" accessibilityRole="alert">
      <Text style={styles.text}>{PAUSED_MESSAGE}</Text>
      <Pressable onPress={() => router.push('/sign-in-again')} accessibilityRole="button" testID="key-banner-go" style={styles.button}>
        <Text style={styles.buttonText}>Sign in</Text>
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles(() => ({
  wrap: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: colors.warn, paddingBottom: sp(3), paddingHorizontal: sp(4), flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(3) },
  text: { flex: 1, color: colors.onWarn, fontSize: fs(14), fontWeight: '800' },
  button: { backgroundColor: colors.onWarn, paddingVertical: sp(2), paddingHorizontal: sp(4), borderRadius: 8 },
  buttonText: { color: colors.warn, fontSize: fs(14), fontWeight: '800' },
}));
