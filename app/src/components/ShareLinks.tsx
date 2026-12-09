import { useState } from 'react';
import { Linking, Share, View } from 'react-native';
import { Text } from './AppText';
import { Action } from './Buttons';
import { portalLink, quoteLinkText } from '../lib/odooShare';
import { useOdoo } from '../lib/useOdoo';
import { colors, fs, sp } from '../theme';

/**
 * "Send quote link" / "Send invoice link" (the text goes to the share sheet for the tech to send by hand) and
 * "Odoo's PDF" (opens Odoo's own PDF in the browser). Shown for a record that is in Odoo.
 */
export function ShareLinks({ model, id, kind, testID }: { model: 'sale.order' | 'account.move'; id: number; kind: 'quote' | 'invoice'; testID: string }) {
  const { client } = useOdoo();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!client) return null;
  const run = async (pdf: boolean) => {
    setBusy(true);
    setNote(null);
    try {
      const link = await portalLink(client, model, id, { pdf });
      if (!link) setNote("Odoo has no customer link for this one.");
      else if (pdf) await Linking.openURL(link);
      else await Share.share({ message: quoteLinkText(link, kind) });
    } catch {
      setNote("Couldn't get the link from Odoo. Check the signal and try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: sp(6) }}>
      <Action label={busy ? 'Getting the link...' : `Send ${kind} link`} disabled={busy} onPress={() => run(false)} testID={`${testID}-link`} />
      {kind === 'quote' ? <Action label="Odoo's PDF" disabled={busy} onPress={() => run(true)} testID={`${testID}-pdf`} /> : null}
      {note ? <Text style={{ color: colors.muted, fontSize: fs(15) }} testID={`${testID}-note`}>{note}</Text> : null}
    </View>
  );
}
