import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { Action } from '../components/Buttons';
import { ChipRow } from '../components/controls';
import type { AddressSuggestion } from '../lib/addressSuggest';
import { Customer, suggestCustomers } from '../lib/customers';
import { DEFAULT_MATCH_FORM } from '../lib/forms';
import { useGarageTools } from '../lib/industry';
import { defaultJobTypes } from '../lib/jobTypes';
import { useFsmTemplates } from '../lib/useFsmTemplates';
import { log } from '../lib/log';
import { useAddressSuggestions } from '../lib/useAddressSuggestions';
import { useCustomers } from '../lib/useCustomers';
import { rememberPoint } from '../lib/useGeocode';
import { useJobs } from '../lib/useJobs';
import { useMaintenancePlans } from '../lib/useMaintenancePlans';
import { toTicketPlan } from '../components/PlanRow';
import { setPlan, ShipTo } from '../lib/ticket';
import { ServiceAddressPicker } from '../components/ServiceAddressPicker';
import { useOdoo } from '../lib/useOdoo';
import { coverText, fetchCover, fetchUnits, Unit, Cover, fetchEarlierJobs, EarlierJob } from '../lib/jobLinks';
import { fetchOpenOrders, OpenOrder, ticketFromOrder } from '../lib/odooOpenOrders';
import { formatMoney } from '../lib/prices';
import { colors, touch, type, bw, fs, rad, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

type When = 'now' | 'later';

/**
 * A new job in three answers: who, what's wrong, and whether it's now. "Now"
 * opens the job hub straight away; "Later" saves it and opens the schedule
 * to book a time.
 */
export function NewJobScreen() {
  const styles = useStyles();
  const garage = useGarageTools();
  const { customers } = useCustomers();
  const { add, setTicket, setOdooOrder } = useJobs();
  const { client } = useOdoo();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [picked, setPicked] = useState<Customer | null>(null);
  const templates = useFsmTemplates();
  // Odoo's Field Service templates when it has some, otherwise the built-in kinds of job.
  const kinds = templates.length ? templates.map((t) => t.name) : [...defaultJobTypes(garage)];
  const [chosen, setWhat] = useState<string | null>(null);
  const what = chosen && kinds.includes(chosen) ? chosen : kinds[0];
  // Home opens this form on "Now, I'm here"; the Jobs tab opens it on "Book a time".
  const { when: whenParam, warranty: warrantyParam } = useLocalSearchParams<{ when?: string; warranty?: string }>();
  const [when, setWhen] = useState<When>(whenParam === 'later' ? 'later' : 'now');
  const suggestions = picked ? [] : suggestCustomers(customers, name);
  // After a pick (a customer or a suggested address) the address list stays closed until it's edited.
  const [addressPicked, setAddressPicked] = useState(false);
  // Typing in the address box turns suggestions on again, even for a saved customer (one with no address on file needs them most).
  const [addressTyped, setAddressTyped] = useState(false);
  // "Different service address": a customer whose jobs are at a different site each time.
  const [different, setDifferent] = useState(false);
  const [shipTo, setShipTo] = useState<ShipTo | undefined>(undefined);
  const places = useAddressSuggestions(address, addressPicked || (!!picked && !addressTyped && !different));
  // Work waiting on approval, or approved and not invoiced: this job can pick up that order instead of starting a new ticket.
  const [orders, setOrders] = useState<OpenOrder[]>([]);
  const [orderPick, setOrderPick] = useState<OpenOrder | null>(null);
  // Closed jobs for this customer: a warranty callback can say which one it is about. Shown only when there are some.
  const [earlier, setEarlier] = useState<(EarlierJob & { stage: string; when?: number })[]>([]);
  const [earlierPick, setEarlierPick] = useState<EarlierJob | null>(null);
  const [earlierOpen, setEarlierOpen] = useState(false);
  const [units, setUnits] = useState<Unit[]>([]);
  const [unitPick, setUnitPick] = useState<Unit[]>([]);
  const [cover, setCover] = useState<Cover | undefined>(undefined);
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const partnerId = picked?.odooId;
  useEffect(() => {
    setOrderPick(null);
    setOrders([]);
    setEarlier([]);
    setEarlierPick(null);
    setEarlierOpen(false);
    setCover(undefined);
    setUnits([]);
    setUnitPick([]);
    if (!client || !partnerId) return;
    let live = true;
    fetchUnits(client, partnerId).then((r) => live && setUnits(r)).catch(() => undefined);
    fetchCover(client, partnerId).then((r) => live && setCover(r)).catch(() => undefined);
    fetchEarlierJobs(client, partnerId, warrantyParam ? 20 : 5)
      .then((r) => live && (setEarlier(r), warrantyParam && setEarlierOpen(true)))
      .catch((e) => log.warn('job', `couldn't list earlier jobs: ${e instanceof Error ? e.message : String(e)}`));
    fetchOpenOrders(client, partnerId)
      .then((r) => live && setOrders(r))
      .catch((e) => log.warn('job', `couldn't list open orders: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      live = false;
    };
  }, [client, partnerId]);
  const canStart = name.trim() !== '' || address.trim() !== '';

  const pick = (c: Customer) => {
    setPicked(c);
    setName(c.name);
    setAddress(c.address);
    setAddressTyped(false);
    setDifferent(false);
    setShipTo(undefined);
    setPhone(c.phone);
  };
  // Opened from a customer's page ("New job for ..."): start with them picked.
  const { customer: fromCustomer, plan: planParam } = useLocalSearchParams<{ customer?: string; plan?: string }>();
  // Opened to renew or add a maintenance plan: the new ticket starts with that plan on it.
  const plans = useMaintenancePlans();
  const startPlan = planParam ? plans.find((p) => String(p.id) === planParam) : undefined;
  useEffect(() => {
    const c = fromCustomer ? customers.find((x) => x.id === fromCustomer) : undefined;
    if (c && !picked) pick(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromCustomer, customers]);

  const pickPlace = (a: AddressSuggestion) => {
    const c = a.customerId ? customers.find((x) => x.id === a.customerId) : undefined;
    if (c && !name.trim()) pick(c);
    // A house under a customer: their details, at this house.
    if (a.addressId || !c || name.trim()) setAddress(a.address);
    if (different && a.addressId) setShipTo({ id: a.addressId, address: a.address });
    if (a.addressId && !c && !name.trim() && a.customerName) setName(a.customerName);
    if (a.point) rememberPoint(a.address, a.point);
    setAddressPicked(true);
  };

  const start = async () => {
    // Read the linked order first, so a failure leaves the screen as it is and nothing half-made.
    let linked: Awaited<ReturnType<typeof ticketFromOrder>> | undefined;
    if (orderPick && client) {
      setLinking(true);
      setLinkError(null);
      try {
        linked = await ticketFromOrder(client, orderPick, Date.now());
      } catch (e) {
        setLinkError(`${e instanceof Error ? e.message : String(e)} Pick "No, new ticket" to start without it.`);
        setLinking(false);
        return;
      }
      setLinking(false);
    }
    const job = add({ mode: 'match', form: DEFAULT_MATCH_FORM }, { customer: name, address, phone, notes: '' }, { title: '' }, { what, customerId: picked?.id, ...(earlierPick ? { earlierJob: { id: earlierPick.id, name: earlierPick.name }, ...(unitPick.length ? { units: unitPick } : {}) } : {}) });
    if (shipTo) setTicket(job.id, (t) => ({ ...t, shipTo }));
    if (linked) {
      const t = linked;
      setOdooOrder(job.id, t.order!);
      setTicket(job.id, () => t);
    }
    if (startPlan) setTicket(job.id, (t) => setPlan(t, toTicketPlan(startPlan)));
    log.info('job', `new job ${job.id} (${what}, ${when}${linked ? `, order ${linked.order?.name}` : ''})`);
    if (startPlan) router.replace({ pathname: '/ticket/[id]', params: { id: job.id } });
    else if (when === 'now') router.replace({ pathname: '/job/[id]', params: { id: job.id } });
    else router.replace({ pathname: '/schedule', params: { job: job.id } });
  };

  return (
    <View style={styles.stack} testID="new-job">
      <Text style={styles.label}>Customer</Text>
      <TextInput
        value={name}
        onChangeText={(v) => {
          setName(v);
          if (picked && v !== picked.name) {
            setPicked(null);
            setDifferent(false);
            setShipTo(undefined);
          }
        }}
        placeholder="Name or phone"
        placeholderTextColor={colors.muted}
        autoCorrect={false}
        accessibilityLabel="Customer"
        testID="new-job-name"
        style={styles.input}
      />
      {suggestions.map((c) => (
        <Pressable key={c.id} onPress={() => pick(c)} accessibilityRole="button" testID={`new-job-pick-${c.id}`} style={({ pressed }) => [styles.suggestion, pressed && styles.pressed]}>
          <Text style={styles.suggestName}>{c.name}</Text>
          <Text style={styles.suggestSub}>{[c.address, c.phone].filter(Boolean).join(' · ') || 'Saved customer'}</Text>
        </Pressable>
      ))}
      {picked ? <Text style={styles.meta}>Saved customer{picked.odooId ? ', in Odoo' : ''}.</Text> : null}
      <TextInput
        value={address}
        onChangeText={(v) => {
          setAddress(v);
          setShipTo(undefined);
          setAddressTyped(true);
          setAddressPicked(false);
        }}
        placeholder="Address"
        placeholderTextColor={colors.muted}
        autoCorrect={false}
        textContentType="fullStreetAddress"
        autoComplete="street-address"
        accessibilityLabel="Address"
        testID="new-job-address"
        style={styles.input}
      />
      {places.map((a, i) => (
        <Pressable key={`${a.customerId ?? 'map'}-${a.address}`} onPress={() => pickPlace(a)} accessibilityRole="button" testID={`new-job-place-${i}`} style={({ pressed }) => [styles.suggestion, pressed && styles.pressed]}>
          <Text style={styles.suggestName}>{a.name ? a.name : a.street || a.address}</Text>
          <Text style={styles.suggestSub}>{a.name ? `${a.address} · ${a.addressId ? 'House in Odoo' : 'Saved customer'}` : [a.city, a.zip].filter(Boolean).join(' ')}</Text>
        </Pressable>
      ))}
      {picked?.odooId ? (
        <>
          <Action label={different ? 'Different service address ✓' : 'Different service address'} onPress={() => setDifferent((d) => !d)} testID="new-job-different" />
          {different ? (
            <ServiceAddressPicker
              partnerId={picked.odooId}
              billedName={picked.name}
              value={shipTo?.id}
              onPick={(a) => {
                setAddress(a.address);
                setShipTo({ id: a.id, address: a.address });
                setAddressPicked(true);
              }}
            />
          ) : null}
        </>
      ) : null}
      <TextInput value={phone} onChangeText={setPhone} placeholder="Phone" placeholderTextColor={colors.muted} keyboardType="phone-pad" accessibilityLabel="Phone" testID="new-job-phone" style={styles.input} />

      {kinds.length > 1 ? (
        <>
          <Text style={styles.label}>What's wrong</Text>
          <ChipRow options={kinds.map((t) => ({ label: t, value: t }))} value={what} onChange={setWhat} testID="new-job-what" />
        </>
      ) : null}

      <Text style={styles.label}>When</Text>
      <ChipRow
        options={[
          { label: "Now, I'm here", value: 'now' as const },
          { label: 'Book a time', value: 'later' as const },
        ]}
        value={when}
        onChange={setWhen}
        testID="new-job-when"
      />
      {orders.length ? (
        <>
          <Text style={styles.label}>Sales order</Text>
          <Pressable onPress={() => setOrderPick(null)} accessibilityRole="radio" accessibilityState={{ selected: !orderPick }} testID="new-job-order-none" style={({ pressed }) => [styles.suggestion, !orderPick && styles.picked, pressed && styles.pressed]}>
            <Text style={styles.suggestName}>No, new ticket</Text>
            <Text style={styles.suggestSub}>Start the usual way</Text>
          </Pressable>
          {orders.map((o) => (
            <Pressable key={o.id} onPress={() => setOrderPick(o)} accessibilityRole="radio" accessibilityState={{ selected: orderPick?.id === o.id }} testID={`new-job-order-${o.id}`} style={({ pressed }) => [styles.suggestion, orderPick?.id === o.id && styles.picked, pressed && styles.pressed]}>
              <Text style={styles.suggestName}>
                Link {o.name} · {formatMoney(o.total)}
              </Text>
              <Text style={styles.suggestSub}>{[o.status, o.ref].filter(Boolean).join(' · ')}</Text>
            </Pressable>
          ))}
          {orderPick ? <Text style={styles.meta}>The order's items become this job's ticket. Create invoice ties the invoice to {orderPick.name}.</Text> : null}
          {linkError ? <Text style={styles.meta} testID="new-job-order-error">{linkError}</Text> : null}
        </>
      ) : null}
      {earlier.length ? (
        <>
          <Pressable onPress={() => setEarlierOpen((o) => !o)} accessibilityRole="button" testID="new-job-earlier-toggle" style={({ pressed }) => [styles.suggestion, earlierPick && styles.picked, pressed && styles.pressed]}>
            <Text style={styles.suggestName}>{earlierPick ? `Warranty callback for ${earlierPick.name}` : 'Is this a warranty callback?'}</Text>
            <Text style={styles.suggestSub}>{[earlierPick ? 'Tap to change' : 'Pick the earlier job it is about', coverText(cover, Date.now())?.text].filter(Boolean).join(' · ')}</Text>
          </Pressable>
          {earlierOpen || earlierPick ? (
            <>
              {earlierOpen ? (
                <>
                  <Pressable onPress={() => { setEarlierPick(null); setEarlierOpen(false); }} accessibilityRole="radio" accessibilityState={{ selected: !earlierPick }} testID="new-job-earlier-none" style={({ pressed }) => [styles.suggestion, !earlierPick && styles.picked, pressed && styles.pressed]}>
                    <Text style={styles.suggestName}>No, a new problem</Text>
                  </Pressable>
                  {earlier.map((e) => (
                    <Pressable key={e.id} onPress={() => { setEarlierPick(e); setEarlierOpen(false); }} accessibilityRole="radio" accessibilityState={{ selected: earlierPick?.id === e.id }} testID={`new-job-earlier-${e.id}`} style={({ pressed }) => [styles.suggestion, earlierPick?.id === e.id && styles.picked, pressed && styles.pressed]}>
                      <Text style={styles.suggestName}>{e.name}</Text>
                      <Text style={styles.suggestSub}>{[e.stage, e.when ? new Date(e.when).toLocaleDateString() : ''].filter(Boolean).join(' · ')}</Text>
                    </Pressable>
                  ))}
                </>
              ) : null}
              {earlierPick && coverText(cover, Date.now())?.expired ? <Text style={styles.meta} testID="new-job-cover-expired">{coverText(cover, Date.now())!.text}</Text> : null}
              {earlierPick && units.length ? (
                <>
                  <Text style={styles.meta}>Which unit is it about? (optional)</Text>
                  {units.map((u) => {
                    const on = unitPick.some((x) => x.id === u.id);
                    return (
                      <Pressable key={u.id} onPress={() => setUnitPick((p) => (on ? p.filter((x) => x.id !== u.id) : [...p, u]))} accessibilityRole="checkbox" accessibilityState={{ checked: on }} testID={`new-job-unit-${u.id}`} style={({ pressed }) => [styles.suggestion, on && styles.picked, pressed && styles.pressed]}>
                        <Text style={styles.suggestName}>{u.name}</Text>
                      </Pressable>
                    );
                  })}
                </>
              ) : null}
              {earlierPick ? <Text style={styles.meta}>Closing this job files it as a Warranty visit, listed on {earlierPick.name}'s invoice.</Text> : null}
            </>
          ) : null}
        </>
      ) : null}
      <Action label={linking ? 'Reading the order...' : when === 'now' ? 'Start job' : 'Save and book'} primary disabled={!canStart || linking} onPress={start} testID="new-job-start" />
      {!canStart ? <Text style={styles.meta}>Add a name or an address first.</Text> : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(10) },
  label: { fontSize: fs(15), fontWeight: '800', letterSpacing: 0.5, color: colors.muted, marginTop: sp(6) },
  input: { minHeight: touch.min, borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(14), fontSize: type.body, fontWeight: '700', color: colors.text, backgroundColor: colors.card },
  suggestion: { minHeight: touch.min, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: colors.line, paddingVertical: sp(6) },
  suggestName: { fontSize: fs(17), fontWeight: '800', color: colors.text },
  suggestSub: { fontSize: fs(15), fontWeight: '600', color: colors.muted },
  pressed: { backgroundColor: colors.info },
  picked: { backgroundColor: colors.info, borderRadius: rad(12), paddingHorizontal: sp(10) },
  meta: { fontSize: fs(15), fontWeight: '600', color: colors.muted },
}));
