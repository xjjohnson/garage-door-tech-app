import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from './AppText';
import { Action } from './Buttons';
import { AddressSheet } from './AddressSheet';
import { addAddress, AddressFields, ContactAddress } from '../lib/odooContacts';
import { useContactAddresses } from '../lib/useContactAddresses';
import { useOdoo } from '../lib/useOdoo';
import { colors, type, bw, rad, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

/**
 * "Different service address": for a customer whose jobs are at a different
 * site every time. Lists the sites saved under their Odoo contact (by site
 * name), and adds a new one. Finding any other address is the address box
 * above it. Picking one gives its Odoo contact id (the delivery address).
 */
export function ServiceAddressPicker({ partnerId, value, onPick }: { partnerId: number; value?: number; onPick: (a: ContactAddress) => void }) {
  const styles = useStyles();
  const { client } = useOdoo();
  const { addresses, error, online, refresh } = useContactAddresses(partnerId);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const sites = addresses.filter((a) => a.type === 'delivery' || a.type === 'other');
  const add = async (f: AddressFields) => {
    if (!client || !online) {
      setAddError('Needs signal and Odoo sign-in.');
      return;
    }
    setBusy(true);
    try {
      const id = await addAddress(client, partnerId, { ...f, type: f.type === 'delivery' || f.type === 'other' ? f.type : 'delivery' });
      await refresh();
      onPick({ ...f, id, type: 'delivery' });
      setAdding(false);
      setAddError(null);
    } catch (e) {
      setAddError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={styles.stack} testID="service-address">
      <Text style={styles.label}>Saved addresses for this customer</Text>
      {sites.length === 0 ? <Text style={styles.meta}>{error ? `Couldn't read Odoo's addresses: ${error}` : 'None saved yet. Type an address above or add one.'}</Text> : null}
      {sites.map((a) => (
        <Pressable key={a.id} onPress={() => onPick(a)} accessibilityRole="button" accessibilityState={{ selected: a.id === value }} testID={`service-address-${a.id}`} style={({ pressed }) => [styles.row, a.id === value && styles.on, pressed && styles.pressed]}>
          <Text style={styles.name}>{a.name.trim() || a.address}</Text>
          {a.name.trim() ? <Text style={styles.meta}>{a.address}</Text> : null}
        </Pressable>
      ))}
      <Action label="Add new address" onPress={() => { setAddError(null); setAdding(true); }} testID="service-address-add" />
      <AddressSheet visible={adding} busy={busy} error={addError} onSave={add} onCancel={() => setAdding(false)} />
    </View>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(8) },
  label: { fontSize: type.label, fontWeight: '800', color: colors.text },
  row: { borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.border, backgroundColor: colors.card, padding: sp(12), gap: sp(2) },
  on: { borderColor: colors.selected, backgroundColor: colors.info },
  name: { fontSize: type.body, fontWeight: '800', color: colors.text },
  meta: { fontSize: type.label, color: colors.muted },
  pressed: { backgroundColor: colors.info },
}));
