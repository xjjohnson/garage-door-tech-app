import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from './AppText';
import { Action } from './Buttons';
import { AddressSheet } from './AddressSheet';
import { CustomerSearch } from '../screens/JobAddressScreen';
import { addAddress, AddressFields, addressChoices, ContactAddress, fetchCustomerAddresses, FoundCustomer } from '../lib/odooContacts';
import { workSummary } from '../lib/odooAddressWork';
import { formatMoney } from '../lib/prices';
import { useAddressWork } from '../lib/useAddressWork';
import { useContactAddresses } from '../lib/useContactAddresses';
import { useOdoo } from '../lib/useOdoo';
import { colors, type, bw, rad, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

/**
 * "Different service address": for a customer whose jobs are at a different
 * site every time. Asks whose address the job is at (a customer search, like
 * the Job page's Address row), lists that customer's addresses with their
 * invoice history, and adds a new one under them. The billed customer stays
 * the same; the pick is the delivery address (its Odoo contact id).
 */
export function ServiceAddressPicker({ partnerId, billedName, value, onPick }: { partnerId: number; billedName: string; value?: number; onPick: (a: ContactAddress, site?: string) => void }) {
  const styles = useStyles();
  const [site, setSite] = useState<FoundCustomer | null>(null);
  const [own, setOwn] = useState(false);
  if (site) return <SiteAddresses site={site} value={value} onPick={(a) => onPick(a, site.name)} onOther={() => setSite(null)} />;
  if (own) return <OwnAddresses partnerId={partnerId} value={value} onPick={onPick} onSearch={() => setOwn(false)} />;
  return (
    <View style={styles.stack} testID="service-address">
      <Text style={styles.label}>Whose address is the job at?</Text>
      <CustomerSearch onPick={setSite} />
      <Action label={`Use ${billedName || 'this customer'}'s own addresses`} onPress={() => setOwn(true)} testID="service-address-own" />
    </View>
  );
}

/** One customer's addresses (their main one and each under them), with what's been invoiced at each. */
function SiteAddresses({ site, value, onPick, onOther }: { site: FoundCustomer; value?: number; onPick: (a: ContactAddress) => void; onOther: () => void }) {
  const styles = useStyles();
  const { client } = useOdoo();
  const [read, setRead] = useState<{ mains: FoundCustomer[]; under: ContactAddress[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const load = async () => {
    if (!client) return;
    try {
      setRead(await fetchCustomerAddresses(client, site.ids));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, site.id]);
  const [first, ...more] = read?.mains ?? [];
  const main = first?.address || site.address;
  const choices = addressChoices({ id: site.id, address: main }, read?.under ?? [], more.filter((m) => m.address));
  const work = useAddressWork(choices.map((c) => c.id));
  const add = async (f: AddressFields) => {
    if (!client) return;
    setBusy(true);
    try {
      const id = await addAddress(client, site.id, { ...f, type: f.type === 'delivery' || f.type === 'other' ? f.type : 'delivery' });
      await load();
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
      <Text style={styles.label}>{site.name} · pick the site</Text>
      {error ? <Text style={styles.meta}>Couldn&apos;t read Odoo: {error}</Text> : null}
      {client && !read && !error ? <Text style={styles.meta}>Reading Odoo...</Text> : null}
      {choices.map((c) => (
        <Pressable key={c.id} onPress={() => onPick({ id: c.id, type: 'other', name: '', address: c.address, phone: '', email: '' })} accessibilityRole="button" accessibilityState={{ selected: c.id === value }} testID={`service-address-${c.id}`} style={({ pressed }) => [styles.row, c.id === value && styles.on, pressed && styles.pressed]}>
          <Text style={styles.name}>{c.line}</Text>
          <Text style={styles.meta}>{workSummary(work[c.id], formatMoney)}</Text>
        </Pressable>
      ))}
      <Action label={`+ Add an address for ${site.name}`} onPress={() => { setAddError(null); setAdding(true); }} testID="service-address-add" />
      <Action label="Pick a different site customer" onPress={onOther} testID="service-address-other" />
      <AddressSheet visible={adding} busy={busy} error={addError} onSave={add} onCancel={() => setAdding(false)} />
    </View>
  );
}

/** The billed customer's own saved addresses (contacts under them). */
function OwnAddresses({ partnerId, value, onPick, onSearch }: { partnerId: number; value?: number; onPick: (a: ContactAddress) => void; onSearch: () => void }) {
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
      <Action label="Search another customer" onPress={onSearch} testID="service-address-search" />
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
