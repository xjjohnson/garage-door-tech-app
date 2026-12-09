import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { Action } from '../components/Buttons';
import { Page } from '../components/Page';
import { useOdoo } from '../lib/useOdoo';
import { colors, fs, sp, touch } from '../theme';

/** Asks only for a new API key; the address, database and email are already known. */
export default function SignInAgainRoute() {
  const { saved, signIn, status, error } = useOdoo();
  const router = useRouter();
  const [secret, setSecret] = useState('');
  const busy = status === 'signingIn';
  const go = async () => {
    if (saved && (await signIn(saved, secret))) router.back();
  };
  return (
    <Page title="Sign in again" testID="sign-in-again-page">
      <View style={{ gap: sp(3) }}>
        <Text style={{ color: colors.text, fontSize: fs(15) }}>Odoo no longer accepts your sign-in. Everything waiting to send is safe on this phone. Make a new API key in Odoo (your name, My Preferences, Account Security, New API Key) and paste it here.</Text>
        {saved ? <Text style={{ color: colors.muted, fontSize: fs(14) }} testID="sign-in-again-who">{`${saved.login} · ${saved.url}`}</Text> : null}
        <TextInput
          value={secret}
          onChangeText={setSecret}
          placeholder="New API key"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          accessibilityLabel="New API key"
          testID="sign-in-again-secret"
          style={{ minHeight: touch.min, borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingHorizontal: sp(3), color: colors.text, fontSize: fs(16) }}
        />
        {error ? <Text style={{ color: colors.warn, fontSize: fs(14) }} testID="sign-in-again-error">{error}</Text> : null}
        <Action label={busy ? 'Signing in...' : 'Sign in'} primary disabled={busy || !secret || !saved} onPress={go} testID="sign-in-again-go" />
      </View>
    </Page>
  );
}
