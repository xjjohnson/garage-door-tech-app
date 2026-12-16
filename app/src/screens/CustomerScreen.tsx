import { router } from 'expo-router';
import { useKeyboardHeight } from '../lib/useKeyboardHeight';
import { useEffect, useRef, useState } from 'react';
import type { ScrollViewInstance } from 'react-native';
import { KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { Customer, CustomerFields, customerName, emailLink, summarize } from '../lib/customers';
import { acceptedLabel, formatJobDate, MODE_LABEL, phoneLink } from '../lib/jobs';
import { formatMoney } from '../lib/prices';
import { useCustomers } from '../lib/useCustomers';
import { balance, invoiceLabel, invoiceStatus, STATUS_LABEL } from '../lib/invoices';
import { useInvoices } from '../lib/useInvoices';
import { useJobs } from '../lib/useJobs';
import { AddressSheet } from '../components/AddressSheet';
import { CustomerFiles } from '../components/OdooFiles';
import { PaymentTermsRow } from '../components/PaymentTermsRow';
import { CustomerOdoo, CustomerTab } from '../components/CustomerOdoo';
import { CustomerBadgeLine, CustomerEquipmentChips } from '../components/HouseHistory';
import { OdooNotes } from '../components/OdooNotes';
import { useOdoo } from '../lib/useOdoo';
import { isOwner } from '../lib/scorecard';
import { DeletePlan, planCustomerDelete, runCustomerDelete } from '../lib/customerDelete';
import { CustomerTypeRow } from '../components/CustomerTypeRow';
import { addressLine, ContactAddress, typeLabel } from '../lib/odooContacts';
import { useContactAddresses } from '../lib/useContactAddresses';
import { useAddressWork } from '../lib/useAddressWork';
import { workSummary } from '../lib/odooAddressWork';
import { AddressWorkList } from '../components/AddressWorkList';
import { AddressSuggestions } from '../components/AddressSuggestions';
import { QuickAction } from '../components/Buttons';
import { mapsLink } from '../lib/schedule';
import { colors, radius, shadow, touch, type, bw, fs, rad, sz, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

const CUSTOMER_TABS: { id: CustomerTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'jobs', label: 'Jobs' },
  { id: 'quotes', label: 'Quotes' },
  { id: 'notes', label: 'Notes' },
  { id: 'files', label: 'Files' },
];

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** One customer: how to reach them, and every job at their place, newest first. */
export function CustomerScreen({ customer }: { customer: Customer }) {
  const styles = useStyles();
  const { jobs } = useJobs();
  const { update, apply } = useCustomers();
  const { remove: removeJob } = useJobs();
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<CustomerTab>('overview');
  const s = summarize(customer, jobs);
  const tel = phoneLink(customer.phone);
  const mail = emailLink(customer.email);
  const jobIds = new Set(s.jobs.map((j) => j.id));
  const theirInvoices = useInvoices().invoices.filter((i) => i.customerId === customer.id || jobIds.has(i.jobId));
  const { client } = useOdoo();
  // Signed in, the page shows Odoo's own jobs, quotes and invoices for them; the
  // phone's own list keeps only what hasn't gone to Odoo yet.
  const fromOdoo = !!client && !!customer.odooId;
  const waitingJobs = fromOdoo ? s.jobs.filter((j) => !j.odooJob && !j.odooOrder) : s.jobs;
  const waitingInvoices = fromOdoo ? theirInvoices.filter((i) => !i.odoo) : theirInvoices;
  const owed = waitingInvoices.filter((i) => invoiceStatus(i) !== 'void').reduce((n, i) => n + balance(i), 0);

  return (
    <View style={styles.stack} testID="customer">
      <View style={styles.hero} testID="customer-hero">
        <Text style={styles.name}>{customerName(customer)}</Text>
        {customer.name && customer.address ? <Text style={styles.heroText}>{customer.address}</Text> : null}
        {customer.phone ? <Text style={styles.heroText}>Phone: {customer.phone}</Text> : null}
        {customer.email ? <Text style={styles.heroText}>Email: {customer.email}</Text> : null}
        {customer.notes ? <Text style={styles.heroText}>{customer.notes}</Text> : null}
        <Text style={styles.heroMeta} testID="customer-totals">
          {fromOdoo ? `Customer since ${formatJobDate(customer.createdAt)}.` : null}
          {fromOdoo ? null : plural(s.jobs.length, 'job')}
          {!fromOdoo && s.openJobs > 0 ? `, ${s.openJobs} open` : ''}
          {!fromOdoo && s.acceptedTotal > 0 ? `. ${formatMoney(s.acceptedTotal)} in accepted quotes` : ''}
          {fromOdoo ? null : `. Customer since ${formatJobDate(customer.createdAt)}.`}
        </Text>
        {fromOdoo ? <CustomerBadgeLine partnerId={customer.odooId} onDark /> : null}
        {fromOdoo ? <CustomerEquipmentChips partnerId={customer.odooId} onDark /> : null}
      </View>
      {owed > 0 ? (
        <Text style={styles.owed} testID="customer-owed">
          Owes {formatMoney(owed)}
        </Text>
      ) : null}

      <View style={styles.quickRow}>
        {tel ? <QuickAction icon="phone" label="Call" onPress={() => Linking.openURL(tel).catch(() => undefined)} testID="customer-call" /> : null}
        {tel ? <QuickAction icon="chat" label="Text" onPress={() => Linking.openURL(tel.replace('tel:', 'sms:')).catch(() => undefined)} testID="customer-text" /> : null}
        {customer.address ? <QuickAction icon="pin" label="Go" onPress={() => { const m = mapsLink(customer.address); if (m) Linking.openURL(m).catch(() => undefined); }} testID="customer-go" /> : null}
      </View>
      <View style={styles.tabs} accessibilityRole="tablist" testID="customer-tabs">
        {CUSTOMER_TABS.map((t) => (
          <Pressable key={t.id} onPress={() => setTab(t.id)} accessibilityRole="tab" accessibilityState={{ selected: tab === t.id }} testID={`customer-tab-${t.id}`} style={[styles.tab, tab === t.id && styles.tabOn]}>
            <Text style={[styles.tabText, tab === t.id && styles.tabTextOn]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      {tab === 'overview' ? (
        <>
      <Action primary label={`New job for ${customerName(customer)}`} onPress={() => router.push({ pathname: '/new-job', params: { customer: customer.id } })} testID="customer-new-job" />
      <View style={styles.quickRow}>
        <Action grow label="Warranty visit" onPress={() => router.push({ pathname: '/new-job', params: { customer: customer.id, warranty: '1' } })} testID="customer-warranty" />
        <Action grow label="Edit" onPress={() => setEditing(true)} testID="customer-edit" />
        {mail ? <Action grow label="Email" onPress={() => Linking.openURL(mail).catch(() => undefined)} testID="customer-email" /> : null}
      </View>

      {fromOdoo ? <CustomerTypeRow partnerId={customer.odooId!} /> : null}
      {fromOdoo ? <PaymentTermsRow partnerId={customer.odooId!} /> : null}
      <RemoveCustomer customer={customer} onDone={(plan) => { plan.localJobs.forEach(removeJob); apply((c) => c.filter((x) => x.id !== customer.id)); router.back(); }} />
      {customer.odooId ? <Addresses partnerId={customer.odooId} /> : null}
        </>
      ) : null}

      {fromOdoo && customer.odooId ? <CustomerOdoo partnerId={customer.odooId} customerId={customer.id} name={customerName(customer)} address={customer.address} tab={tab} /> : null}

      {tab === 'files' && fromOdoo && customer.odooId ? <CustomerFiles partnerId={customer.odooId} /> : null}
      {tab === 'files' && !(fromOdoo && customer.odooId) ? <Text style={styles.meta}>Files show once this customer is in Odoo.</Text> : null}
      {tab === 'notes' && fromOdoo && customer.odooId ? <OdooNotes target={{ model: 'res.partner', id: customer.odooId }} title="Customer notes" testID="customer-notes" /> : null}

      {tab === 'jobs' && (!fromOdoo || waitingJobs.length > 0) ? (
        <Text style={styles.section} accessibilityRole="header">
          {fromOdoo ? 'Waiting to go to Odoo' : 'Jobs'}
        </Text>
      ) : null}
      {(tab === 'jobs' ? waitingJobs : []).map((j) => (
        <Pressable
          key={j.id}
          onPress={() => router.push({ pathname: '/quote/[id]', params: { id: j.id } })}
          accessibilityRole="button"
          accessibilityHint="Opens this job's quote"
          testID={`customer-job-${j.id}`}
          style={({ pressed }) => [styles.job, j.status === 'done' && styles.jobDone, pressed && styles.pressed]}
        >
          <Text style={styles.jobTitle}>{j.summaryTitle || MODE_LABEL[j.mode]}</Text>
          {j.address && j.address !== customer.address ? <Text style={styles.detail}>{j.address}</Text> : null}
          {j.accepted ? (
            <Text style={styles.detail}>
              Picked {acceptedLabel(j.accepted)}, {formatMoney(j.accepted.total)}
            </Text>
          ) : null}
          {j.notes ? <Text style={styles.meta}>{j.notes}</Text> : null}
          <Text style={styles.meta}>
            {formatJobDate(j.savedAt)} · {j.status === 'done' ? 'Done' : 'Open'}
          </Text>
        </Pressable>
      ))}

      {tab === 'quotes' && waitingInvoices.length > 0 ? (
        <Text style={styles.section} accessibilityRole="header">
          {fromOdoo ? 'Invoices waiting to go to Odoo' : 'Invoices'}
        </Text>
      ) : null}
      {(tab === 'quotes' ? waitingInvoices : []).map((i) => (
        <Pressable
          key={i.id}
          onPress={() => router.push({ pathname: '/invoice/[id]', params: { id: i.id } })}
          accessibilityRole="button"
          testID={`customer-invoice-${i.id}`}
          style={({ pressed }) => [styles.job, pressed && styles.pressed]}
        >
          <Text style={styles.jobTitle}>
            {invoiceLabel(i)} · {STATUS_LABEL[invoiceStatus(i)]}
          </Text>
          <Text style={styles.meta}>
            {formatMoney(i.total)} · {formatJobDate(i.createdAt)}
          </Text>
        </Pressable>
      ))}

      <CustomerSheet
        visible={editing}
        title="Edit customer"
        initial={customer}
        onCancel={() => setEditing(false)}
        onSave={(f) => {
          update(customer.id, f);
          setEditing(false);
        }}
      />
    </View>
  );
}

const FIELDS: { key: keyof CustomerFields; label: string; placeholder: string; keyboard?: 'phone-pad' | 'email-address'; multiline?: boolean }[] = [
  { key: 'name', label: 'Name', placeholder: 'Person or business' },
  { key: 'phone', label: 'Phone', placeholder: 'Optional', keyboard: 'phone-pad' },
  { key: 'email', label: 'Email', placeholder: 'Optional', keyboard: 'email-address' },
  { key: 'address', label: 'Main address', placeholder: 'Street and town' },
  { key: 'notes', label: 'Notes', placeholder: 'Gate code, dog, best time to call', multiline: true },
];

/**
 * A customer's other addresses in Odoo (the house when a property manager is
 * the customer, a billing address...), with Add and tap to edit. Saving goes
 * straight to Odoo, so it needs signal.
 */
function Addresses({ partnerId }: { partnerId: number }) {
  const styles = useStyles();
  const { addresses, error, busy, online, save } = useContactAddresses(partnerId);
  const [editing, setEditing] = useState<ContactAddress | 'new' | null>(null);
  const work = useAddressWork(addresses.map((a) => a.id));
  return (
    <View style={styles.stack} testID="customer-addresses">
      <Text style={styles.section} accessibilityRole="header">
        Addresses
      </Text>
      {addresses.length === 0 ? <Text style={styles.meta}>No other addresses in Odoo. Add the house here when a property manager or landlord is the customer.</Text> : null}
      {addresses.map((a) => (
        <Pressable key={a.id} onPress={() => setEditing(a)} accessibilityRole="button" accessibilityHint="Edit this address" testID={`customer-address-${a.id}`} style={({ pressed }) => [styles.job, pressed && styles.pressed]}>
          <Text style={styles.meta}>{typeLabel(a.type)}</Text>
          <Text style={styles.jobTitle}>{addressLine(a) || 'No address'}</Text>
          {a.phone ? <Text style={styles.detail}>Phone: {a.phone}</Text> : null}
          <Text style={styles.detail} testID={`customer-address-work-${a.id}`}>{workSummary(work[a.id], formatMoney)}</Text>
        </Pressable>
      ))}
      {error && editing === null ? <Text style={styles.meta}>Couldn&apos;t read Odoo&apos;s addresses: {error}</Text> : null}
      <Action label={online ? 'Add address' : 'Add address (needs Odoo sign-in)'} onPress={() => setEditing('new')} testID="customer-address-add" />
      <AddressSheet
        visible={editing !== null}
        initial={editing && editing !== 'new' ? { type: editing.type, name: editing.name, address: editing.address, phone: editing.phone, email: editing.email } : undefined}
        busy={busy}
        error={editing !== null ? error : null}
        extra={editing && editing !== 'new' ? <AddressWorkList partnerId={partnerId} address={editing.address} work={work[editing.id]} onOpenInvoice={(id) => { setEditing(null); router.push({ pathname: '/odoo-record/[kind]/[id]', params: { kind: 'invoices', id: String(id) } }); }} /> : null}
        onCancel={() => setEditing(null)}
        onSave={async (f) => {
          if (await save(f, editing && editing !== 'new' ? editing.id : undefined)) setEditing(null);
        }}
      />
    </View>
  );
}

/** The customer's details on the phone's own keyboard. A new name or phone is copied onto their jobs. */
export function CustomerSheet({ visible, title, initial, onSave, onCancel }: { visible: boolean; title: string; initial: CustomerFields; onSave: (f: CustomerFields) => void; onCancel: () => void }) {
  const styles = useStyles();
  const [f, setF] = useState<CustomerFields>(initial);
  const kb = useKeyboardHeight();
  const scroll = useRef<ScrollViewInstance>(null);
  const tops = useRef<Partial<Record<keyof CustomerFields, number>>>({});
  const [focused, setFocused] = useState<keyof CustomerFields | null>(null);
  useEffect(() => {
    if (visible) setF({ name: initial.name, phone: initial.phone, email: initial.email, address: initial.address, notes: initial.notes });
  }, [visible, initial]);
  // Bring the field being typed in into view once the keyboard is up.
  useEffect(() => {
    if (!focused || kb === 0) return;
    const y = tops.current[focused];
    if (y !== undefined) scroll.current?.scrollTo({ y: Math.max(0, y - 8), animated: true });
  }, [focused, kb]);
  const canSave = f.name.trim() !== '' || f.address.trim() !== '';
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <KeyboardAvoidingView style={[styles.backdrop, Platform.OS !== 'ios' && kb > 0 && { paddingBottom: kb }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.dismiss} onPress={onCancel} accessibilityLabel="Cancel" />
        <View style={styles.sheet} testID="customer-sheet">
          <View style={styles.titleRow}>
            <Text style={styles.sheetTitle} accessibilityRole="header">
              {title}
            </Text>
            <Pressable onPress={onCancel} style={styles.cancel} accessibilityRole="button" testID="customer-sheet-cancel">
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
          <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.fields}>
            {FIELDS.map((x) => (
              <View key={x.key} style={styles.field} onLayout={(e) => (tops.current[x.key] = e.nativeEvent.layout.y)}>
                <Text style={styles.label}>{x.label}</Text>
                <TextInput
                  value={f[x.key]}
                  onChangeText={(v) => setF((p) => ({ ...p, [x.key]: v }))}
                  onFocus={() => setFocused(x.key)}
                  onBlur={() => setFocused((cur) => (cur === x.key ? null : cur))}
                  placeholder={x.placeholder}
                  placeholderTextColor={colors.muted}
                  multiline={x.multiline}
                  keyboardType={x.keyboard ?? 'default'}
                  autoCapitalize={x.keyboard ? 'none' : 'sentences'}
                  accessibilityLabel={x.label}
                  testID={`customer-field-${x.key}`}
                  style={[styles.input, x.multiline && styles.multiline]}
                />
                {x.key === 'address' ? (
                  <AddressSuggestions typed={f.address} focused={focused === 'address'} reset={visible} onPick={(a) => setF((p) => ({ ...p, address: a.address }))} testID="customer-place" />
                ) : null}
              </View>
            ))}
          </ScrollView>
          {!canSave ? <Text style={styles.meta}>Enter a name or an address.</Text> : null}
          <Pressable
            onPress={() => canSave && onSave(f)}
            disabled={!canSave}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canSave }}
            testID="customer-sheet-save"
            style={({ pressed }) => [styles.save, !canSave && styles.saveOff, pressed && styles.pressed]}
          >
            {({ pressed }) => <Text style={[styles.saveText, pressed && styles.pressedText]}>Save customer</Text>}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Action({ label, onPress, primary, grow, testID }: { label: string; onPress: () => void; primary?: boolean; grow?: boolean; testID?: string }) {
  const styles = useStyles();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" testID={testID} style={({ pressed }) => [styles.button, grow && styles.grow, primary && styles.primary, pressed && styles.pressed]}>
      {({ pressed }) => <Text style={[styles.buttonText, primary && !pressed && styles.primaryText]}>{label}</Text>}
    </Pressable>
  );
}

/** Owner-only Delete / Archive: checks Odoo first so a customer with invoices is archived, never erased. */
function RemoveCustomer({ customer, onDone }: { customer: Customer; onDone: (plan: DeletePlan) => void }) {
  const styles = useStyles();
  const { client } = useOdoo();
  const { jobs } = useJobs();
  const { invoices } = useInvoices();
  const [owner, setOwner] = useState(false);
  const [plan, setPlan] = useState<DeletePlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    if (client) isOwner(client).then((ok) => alive && setOwner(ok), () => undefined);
    return () => {
      alive = false;
    };
  }, [client]);
  if (!owner) return null;
  const check = async () => {
    setError('');
    setBusy(true);
    try {
      setPlan(await planCustomerDelete(client, customer, jobs, invoices));
    } catch (e) {
      setError(`Couldn't check Odoo: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    if (!plan || plan.kind === 'blocked') return;
    setBusy(true);
    try {
      await runCustomerDelete(client, customer, plan.kind);
      onDone(plan);
    } catch (e) {
      setError(`Odoo said no: ${e instanceof Error ? e.message : String(e)}`);
      setBusy(false);
    }
  };
  return (
    <View style={styles.stack}>
      {!plan ? <Action label={busy ? 'Checking Odoo...' : 'Delete or archive customer'} onPress={check} testID="customer-remove" /> : null}
      {plan ? (
        <View style={styles.job} testID="customer-remove-panel">
          <Text style={styles.jobTitle}>{plan.kind === 'archive' ? 'Archive this customer' : plan.kind === 'delete' ? 'Delete this customer' : "Can't remove yet"}</Text>
          <Text style={styles.detail} testID="customer-remove-message">{plan.message}</Text>
          {plan.kind !== 'blocked' ? <Action primary label={busy ? 'Working...' : plan.kind === 'archive' ? 'Archive customer' : 'Delete customer'} onPress={confirm} testID="customer-remove-confirm" /> : null}
          <Action label="Cancel" onPress={() => setPlan(null)} testID="customer-remove-cancel" />
        </View>
      ) : null}
      {error ? <Text style={styles.meta}>{error}</Text> : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(12) },
  hero: { backgroundColor: colors.head, borderRadius: radius.sheet, padding: sp(16), gap: sp(4), ...shadow },
  heroText: { fontSize: fs(16), fontWeight: '600', color: colors.onHead },
  heroMeta: { fontSize: fs(15), fontWeight: '600', color: colors.onHead, opacity: 0.85 },
  tabs: { flexDirection: 'row', gap: sp(6) },
  tab: { paddingHorizontal: sp(14), minHeight: sz(40), justifyContent: 'center', borderRadius: radius.pill },
  tabOn: { backgroundColor: colors.selected },
  tabText: { fontSize: fs(15), fontWeight: '700', color: colors.muted },
  tabTextOn: { color: colors.onSelected },
  quickRow: { flexDirection: 'row', gap: sp(8) },
  grow: { flex: 1 },
  name: { fontSize: type.big, fontWeight: '800', color: colors.onHead },
  detail: { fontSize: type.body, fontWeight: '700', color: colors.text },
  meta: { fontSize: fs(16), fontWeight: '600', color: colors.muted },
  owed: { fontSize: type.value, fontWeight: '800', color: colors.stop },
  section: { fontSize: type.value, fontWeight: '800', color: colors.text, marginTop: sp(8) },
  job: { minHeight: touch.min, padding: sp(12), gap: sp(2), borderRadius: radius.card, borderWidth: bw(1), borderColor: colors.line, backgroundColor: colors.card, ...shadow },
  jobDone: { backgroundColor: colors.card },
  jobTitle: { fontSize: type.body, fontWeight: '800', color: colors.text },
  button: { minHeight: touch.min, borderRadius: radius.field, borderWidth: bw(1), borderColor: colors.line, alignItems: 'center', justifyContent: 'center', paddingHorizontal: sp(10), backgroundColor: colors.card },
  primary: { backgroundColor: colors.selected },
  pressed: { backgroundColor: colors.info },
  buttonText: { fontSize: type.body, fontWeight: '800', color: colors.text, textAlign: 'center' },
  primaryText: { color: colors.onSelected },
  backdrop: { flex: 1, backgroundColor: colors.backdrop, justifyContent: 'flex-end' },
  dismiss: { flex: 1 },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: sp(16), gap: sp(10), maxHeight: '90%' },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(12) },
  sheetTitle: { flex: 1, fontSize: type.value, fontWeight: '800', color: colors.text },
  cancel: { minHeight: touch.min, paddingHorizontal: sp(12), justifyContent: 'center' },
  cancelText: { fontSize: type.body, fontWeight: '800', color: colors.text, textDecorationLine: 'underline' },
  fields: { gap: sp(12), paddingBottom: sp(4) },
  field: { gap: sp(4) },
  label: { fontSize: type.label, fontWeight: '800', color: colors.text },
  input: {
    minHeight: touch.min,
    borderRadius: rad(10),
    borderWidth: bw(1.5),
    borderColor: colors.border,
    paddingHorizontal: sp(14),
    paddingVertical: sp(8),
    fontSize: type.body,
    fontWeight: '700',
    color: colors.text,
    backgroundColor: colors.bg,
  },
  multiline: { minHeight: sz(110), textAlignVertical: 'top' },
  save: { minHeight: touch.bar, borderRadius: rad(12), alignItems: 'center', justifyContent: 'center', backgroundColor: colors.selected },
  saveOff: { backgroundColor: colors.muted },
  saveText: { fontSize: type.value, fontWeight: '800', color: colors.onSelected },
  pressedText: { color: colors.text },
}));
