import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from './AppText';
import { addressDay, AddressWork, fetchAddressJobs } from '../lib/odooAddressWork';
import type { HouseVisit } from '../lib/odooHouse';
import { formatMoney } from '../lib/prices';
import { useOdoo } from '../lib/useOdoo';
import { colors, type, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

/** "Work at this address": its invoices (tap to open) and the jobs Odoo has at that house. */
export function AddressWorkList({ partnerId, address, work, onOpenInvoice }: { partnerId: number; address: string; work?: AddressWork; onOpenInvoice: (id: number) => void }) {
  const styles = useStyles();
  const { status, client } = useOdoo();
  const [jobs, setJobs] = useState<HouseVisit[]>([]);
  useEffect(() => {
    setJobs([]);
    if (status !== 'signedIn' || !client || !address.trim()) return;
    let alive = true;
    fetchAddressJobs(client, partnerId, address)
      .then((j) => alive && setJobs(j))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [status, client, partnerId, address]);
  const now = Date.now();
  const invoices = work?.invoices ?? [];
  return (
    <View style={styles.box} testID="address-work">
      <Text style={styles.title}>Work at this address</Text>
      {invoices.length === 0 && jobs.length === 0 ? <Text style={styles.meta}>No invoices or jobs here yet.</Text> : null}
      {invoices.map((i) => (
        <Pressable key={i.id} onPress={() => onOpenInvoice(i.id)} accessibilityRole="button" testID={`address-invoice-${i.id}`} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
          <View style={styles.grow}>
            <Text style={styles.name}>{i.name}</Text>
            <Text style={styles.meta}>{i.date !== undefined ? addressDay(i.date, now) : 'No date'}</Text>
          </View>
          <View style={styles.right}>
            <Text style={styles.name}>{formatMoney(i.total)}</Text>
            <Text style={i.owed > 0 ? styles.owed : styles.paid}>{i.owed > 0 ? `Owes ${formatMoney(i.owed)}` : 'Paid'}</Text>
          </View>
        </Pressable>
      ))}
      {jobs.length > 0 ? <Text style={styles.sub}>Jobs</Text> : null}
      {jobs.map((j) => (
        <View key={j.id} style={styles.row} testID={`address-job-${j.id}`}>
          <View style={styles.grow}>
            <Text style={styles.name}>{j.name}</Text>
            {j.what ? <Text style={styles.meta}>{j.what}</Text> : null}
          </View>
          <View style={styles.right}>
            <Text style={styles.meta}>{j.stage}</Text>
            {j.when !== undefined ? <Text style={styles.meta}>{addressDay(j.when, now)}</Text> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  box: { gap: sp(6) },
  title: { fontSize: type.label, fontWeight: '800', color: colors.text },
  sub: { fontSize: type.label, fontWeight: '800', color: colors.muted, marginTop: sp(6) },
  row: { flexDirection: 'row', gap: sp(10), paddingVertical: sp(8), borderTopWidth: 1, borderTopColor: colors.border },
  grow: { flex: 1 },
  right: { alignItems: 'flex-end' },
  name: { fontSize: type.body, fontWeight: '800', color: colors.text },
  meta: { fontSize: type.label, color: colors.muted },
  paid: { fontSize: type.label, fontWeight: '800', color: colors.text },
  owed: { fontSize: type.label, fontWeight: '800', color: colors.stop },
  pressed: { backgroundColor: colors.info },
}));
