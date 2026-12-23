/**
 * One strip across the top while something couldn't be saved on this phone.
 * It names what didn't save; the button tries again.
 */
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from './AppText';
import { onUnsavedChange, retryUnsaved, unsavedLabels } from '../lib/saveGuard';
import { colors, fs, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

export function SaveBanner() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [labels, setLabels] = useState<string[]>(unsavedLabels());
  useEffect(() => onUnsavedChange(() => setLabels(unsavedLabels())), []);
  if (!labels.length) return null;
  return (
    <View style={[styles.wrap, { paddingTop: insets.top + sp(3) }]} testID="save-banner" accessibilityRole="alert">
      <Text style={styles.text}>{`Couldn't save ${labels.join(', ')} on this phone. Free up space, then try again.`}</Text>
      <Pressable onPress={() => void retryUnsaved()} accessibilityRole="button" accessibilityLabel="Try saving again" testID="save-banner-retry" style={styles.button}>
        <Text style={styles.buttonText}>Try again</Text>
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles(() => ({
  wrap: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: colors.warnBg, borderBottomWidth: 2, borderBottomColor: colors.warn, paddingBottom: sp(3), paddingHorizontal: sp(4), flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(3) },
  text: { flex: 1, color: colors.warn, fontSize: fs(14), fontWeight: '800' },
  button: { backgroundColor: colors.warn, paddingVertical: sp(2), paddingHorizontal: sp(4), borderRadius: 8 },
  buttonText: { color: colors.warnBg, fontSize: fs(14), fontWeight: '800' },
}));
