import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { Linking, Pressable, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { Action } from '../components/Buttons';
import { ChipRow, SectionTitle } from '../components/controls';
import { OdooFiles } from '../components/OdooFiles';
import { formatJobDate } from '../lib/jobs';
import { log } from '../lib/log';
import { fetchRecord, ListKind, MODEL, OdooRecordDetail, odooWebLink } from '../lib/odooLists';
import { cancelQuote, confirmInvoice, confirmQuote, createInvoiceFromQuote, fetchExtras, LinkedRecord, paymentJournals, RecordExtras } from '../lib/odooRecord';
import { EmailResult, emailedText, emailRecord, fetchInvoicePdf, partnerEmail } from '../lib/odooReports';
import { registerOdooPayment, voidInvoice } from '../lib/odooSales';
import { useAttachments } from '../lib/useAttachments';
import { useAllAccess } from '../lib/useDepartments';
import { useJobs } from '../lib/useJobs';
import { formatMoney } from '../lib/prices';
import { useOdoo } from '../lib/useOdoo';
import { colors, touch, type, bw, fs, rad, sp, radius } from '../theme';
import { makeStyles } from '../lib/makeStyles';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const CONFIRM_MS = 4000;

/** Dollars typed as "12", "12.5" or "$12.50" to cents; 0 when it isn't a number. */
export const toCents = (t: string): number => {
  const n = Number(t.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
};

/** One Odoo quotation or invoice: its lines, payments and links, the buttons Odoo offers on it, emailed with Odoo's own template, or opened in Odoo. */
export function OdooRecordScreen({ kind, id, now = Date.now }: { kind: ListKind; id: number; now?: () => number }) {
  const styles = useStyles();
  const router = useRouter();
  const { jobs } = useJobs();
  const { media } = useAttachments();
  const { client } = useOdoo();
  const { access } = useAllAccess();
  const [pdfBusy, setPdfBusy] = useState(false);
  const model = MODEL[kind];
  const [rec, setRec] = useState<OdooRecordDetail | null>(null);
  const [extras, setExtras] = useState<RecordExtras | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [emailed, setEmailed] = useState<EmailResult | null>(null);
  const [tick, setTick] = useState(0);
  const [armed, setArmed] = useState<'credit' | 'cancel' | null>(null);
  const [paying, setPaying] = useState(false);
  const [journals, setJournals] = useState<{ id: number; name: string }[]>([]);
  const [journal, setJournal] = useState(0);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  // One id per payment form, so a second tap or a retry after a lost reply finds the first payment instead of making another.
  const payId = useRef(`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);

  useEffect(() => {
    if (!client) return;
    let alive = true;
    fetchRecord(client, model, id, now())
      .then((r) => {
        if (!alive) return;
        setRec(r);
        fetchExtras(client, model, r, now()).then((x) => alive && setExtras(x));
      })
      .catch((e) => alive && setError(message(e)));
    return () => {
      alive = false;
    };
  }, [client, model, id, now, tick]);

  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(null), CONFIRM_MS);
    return () => clearTimeout(t);
  }, [armed]);

  const reload = useCallback(() => setTick((n) => n + 1), []);

  if (!client) return <Text style={styles.meta}>Sign in to Odoo (Jobs › Team) to open this.</Text>;
  if (error && !rec) return <Text style={styles.error} testID="odoo-record-error">Couldn't read Odoo: {error}</Text>;
  if (!rec) return <Text style={styles.meta}>Reading Odoo...</Text>;

  const quote = kind === 'quotations';
  const what = quote ? 'quotation' : rec.refund ? 'credit note' : 'invoice';
  const state = extras?.state ?? '';
  const canEmail = quote ? rec.status !== 'Cancelled' : !/(^|· )(Draft|Cancelled)$/.test(rec.status);
  const owed = !quote && rec.residual && rec.residual > 0 && !/(^|· )Draft$/.test(rec.status) && !rec.refund ? rec.residual : 0;
  const canCredit = !quote && !rec.refund && state === 'posted' && (access.owner || access.office);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      reload();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const ask = async () => {
    setBusy(true);
    setError(null);
    setEmailed(null);
    try {
      setConfirm(await partnerEmail(client, rec.partnerId));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    setConfirm(null);
    setBusy(true);
    try {
      const r = await emailRecord(client, model, rec.id, rec.partnerId);
      setEmailed(r);
      log.info('odoo', `${rec.name} email: ${r.state}`);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const openPay = async () => {
    setPaying(true);
    setAmount((owed / 100).toFixed(2));
    const list = journals.length ? journals : await paymentJournals(client);
    setJournals(list);
    setJournal((j) => j || list[0]?.id || 0);
  };
  const payCents = toCents(amount);
  const methodName = journals.find((j) => j.id === journal)?.name ?? '';
  const recordPayment = () =>
    run(async () => {
      if (!journal) throw new Error('Odoo has no cash or bank journal to record a payment in.');
      await registerOdooPayment(client, rec.id, journal, payCents, [methodName, note.trim()].filter(Boolean).join(' · '), `[app ${payId.current}]`, now());
      log.info('odoo', `${rec.name} payment ${payCents} in journal ${journal}`);
      setPaying(false);
      setNote('');
      payId.current = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    });

  const job = quote ? jobs.find((j) => j.odooOrder?.id === rec.id) : undefined;
  const openPdf = async () => {
    if (!media) return;
    setPdfBusy(true);
    setError(null);
    try {
      const f = await fetchInvoicePdf(client, rec.id);
      if (!f) setError("This Odoo can't make the PDF. Use Open in Odoo.");
      else if (media.openPdf) await media.openPdf(f.base64, f.name);
      else if (media.shareBase64Pdf) await media.shareBase64Pdf(f.base64, f.name);
    } catch (e) {
      setError(message(e));
    } finally {
      setPdfBusy(false);
    }
  };
  const open = (k: ListKind, r: LinkedRecord) => router.push({ pathname: '/odoo-record/[kind]/[id]', params: { kind: k, id: String(r.id) } });

  const details: [string, string][] = [
    ['Customer', rec.customer],
    ['Date', rec.date ? formatJobDate(rec.date) : ''],
    quote ? ['Good until', extras?.expires ? formatJobDate(extras.expires) : ''] : ['Due', rec.due ? formatJobDate(rec.due) : ''],
    ['Payment terms', extras?.terms ?? ''],
    ['Salesperson', extras?.salesperson ?? ''],
    ['Quote template', extras?.template ?? ''],
    ['Reference', rec.ref ?? ''],
    ['Source', (extras?.origin ?? '').replace(/\s*Johnsons\s+\S+/g, '').trim()],
    ['Signed', extras?.signedBy ? `${extras.signedBy}${extras.signedAt ? ` · ${formatJobDate(extras.signedAt)}` : ''}` : ''],
  ];
  const shown = details.filter(([, v]) => v);

  return (
    <View style={styles.stack} testID="odoo-record">
      <Text style={styles.title}>{rec.name}</Text>
      <View style={styles.chipRow}>
        <Text style={[styles.chip, rec.warn && styles.chipWarn]} testID="odoo-record-chip">
          {rec.status}
        </Text>
      </View>
      <Text style={styles.customer}>{rec.customer || 'No customer'}</Text>
      <Text style={[styles.meta, rec.warn && styles.warnText]} testID="odoo-record-status">
        {[rec.date ? formatJobDate(rec.date) : '', rec.due && kind === 'invoices' ? `due ${formatJobDate(rec.due)}` : '', rec.ref].filter(Boolean).join(' · ')}
      </Text>

      <View style={styles.card}>
        {rec.lines.map((l, i) =>
          l.heading ? (
            <Text key={i} style={styles.heading}>
              {l.label}
            </Text>
          ) : (
            <View key={i} style={styles.line}>
              <View style={styles.lineLabel}>
                <Text style={styles.lineText}>{l.label}</Text>
                <Text style={styles.meta} testID={`odoo-record-line-${i}`}>
                  {l.qty} × {formatMoney(l.unit)}
                  {l.id && extras?.taxByLine[l.id] ? ` · ${extras.taxByLine[l.id]}` : ''}
                </Text>
              </View>
              <Text style={styles.lineValue}>{formatMoney(l.subtotal)}</Text>
            </View>
          ),
        )}
        <View style={styles.line}>
          <Text style={styles.lineLabel}>Before tax</Text>
          <Text style={styles.lineValue}>{formatMoney(rec.untaxed)}</Text>
        </View>
        <View style={styles.line}>
          <Text style={styles.lineLabel}>Tax</Text>
          <Text style={styles.lineValue}>{formatMoney(rec.tax)}</Text>
        </View>
        <View style={styles.line}>
          <Text style={styles.total}>Total</Text>
          <Text style={styles.total} testID="odoo-record-total" adjustsFontSizeToFit numberOfLines={1}>
            {formatMoney(rec.total)}
          </Text>
        </View>
        {owed > 0 ? (
          <View style={styles.line}>
            <Text style={[styles.total, styles.warnText]}>Still owed</Text>
            <Text style={[styles.total, styles.warnText]} testID="odoo-record-owed" adjustsFontSizeToFit numberOfLines={1}>
              {formatMoney(owed)}
            </Text>
          </View>
        ) : null}
        {!quote && rec.refund && rec.residual && rec.residual > 0 && !/(^|· )Draft$/.test(rec.status) ? (
          <View style={styles.line}>
            <Text style={[styles.total, styles.warnText]}>Refund owed</Text>
            <Text style={[styles.total, styles.warnText]} testID="odoo-record-owed">
              {formatMoney(rec.residual)}
            </Text>
          </View>
        ) : null}
      </View>

      {!quote && extras && extras.payments.length > 0 ? (
        <View testID="odoo-record-payments">
          <SectionTitle>Payments</SectionTitle>
          <View style={styles.card}>
            {extras.payments.map((p) => (
              <View key={p.id} style={styles.line}>
                <View style={styles.lineLabel}>
                  <Text style={styles.lineText}>{p.method}</Text>
                  {p.at ? <Text style={styles.meta}>{formatJobDate(p.at)}</Text> : null}
                </View>
                <Text style={styles.lineValue}>{formatMoney(p.amount)}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {owed > 0 && !paying ? <Action label="Record payment" primary disabled={busy} onPress={openPay} testID="odoo-record-pay" /> : null}
      {paying ? (
        <View style={styles.card} testID="odoo-record-pay-form">
          <Text style={styles.detail}>Record a payment</Text>
          {journals.length > 1 ? <ChipRow options={journals.map((j) => ({ value: j.id, label: j.name }))} value={journal} onChange={setJournal} scroll testID="odoo-record-pay-method" /> : null}
          <TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="Amount" placeholderTextColor={colors.muted} accessibilityLabel="Payment amount" testID="odoo-record-pay-amount" style={styles.input} />
          <TextInput value={note} onChangeText={setNote} placeholder="Check number or note (optional)" placeholderTextColor={colors.muted} accessibilityLabel="Payment note" testID="odoo-record-pay-note" style={styles.input} />
          {payCents > owed ? (
            <Text style={styles.error} testID="odoo-record-pay-toomuch">
              That is more than the {formatMoney(owed)} still owed.
            </Text>
          ) : null}
          <Action label={payCents > 0 ? `Record ${formatMoney(payCents)}${methodName ? ` · ${methodName}` : ''}` : 'Enter the amount'} primary disabled={busy || payCents <= 0 || payCents > owed || !journal} onPress={recordPayment} testID="odoo-record-pay-go" />
          <Action label="Cancel" onPress={() => setPaying(false)} testID="odoo-record-pay-cancel" />
        </View>
      ) : null}

      {quote && extras && state === 'draft' ? (
        <Action label={busy ? 'Working...' : 'Confirm quote'} primary disabled={busy} onPress={() => run(() => confirmQuote(client, rec.id))} testID="odoo-record-confirm" />
      ) : null}
      {quote && extras && state === 'sale' && extras.invoices.length === 0 ? (
        <Action
          label={busy ? 'Working...' : 'Create invoice'}
          primary
          disabled={busy}
          onPress={() =>
            run(async () => {
              const made = await createInvoiceFromQuote(client, rec.id, extras.jobs.map((j) => j.id));
              router.push({ pathname: '/odoo-record/[kind]/[id]', params: { kind: 'invoices', id: String(made) } });
            })
          }
          testID="odoo-record-create-invoice"
        />
      ) : null}
      {!quote && extras && state === 'draft' ? <Action label={busy ? 'Working...' : 'Confirm invoice'} primary disabled={busy} onPress={() => run(() => confirmInvoice(client, rec.id))} testID="odoo-record-post" /> : null}

      {extras && (extras.quote || extras.invoices.length > 0 || extras.jobs.length > 0) ? (
        <View testID="odoo-record-links">
          <SectionTitle>Linked in Odoo</SectionTitle>
          <View style={styles.card}>
            {extras.quote ? <LinkRow label={`Quotation ${extras.quote.name}`} detail={extras.quote.status} onPress={() => open('quotations', extras.quote!)} styles={styles} testID="odoo-record-link-quote" /> : null}
            {extras.invoices.map((i) => (
              <LinkRow key={i.id} label={`Invoice ${i.name}`} detail={`${i.status}${i.total ? ` · ${formatMoney(i.total)}` : ''}`} warn={i.warn} onPress={() => open('invoices', i)} styles={styles} testID={`odoo-record-link-invoice-${i.id}`} />
            ))}
            {extras.jobs.map((j) => (
              <View key={j.id} style={styles.linkRow} testID={`odoo-record-link-job-${j.id}`}>
                <Text style={styles.lineText}>Job {j.name}</Text>
                {j.status ? <Text style={styles.meta}>{j.status}</Text> : null}
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {shown.length > 0 ? (
        <View testID="odoo-record-details">
          <SectionTitle>Details</SectionTitle>
          <View style={styles.card}>
            {shown.map(([k, v]) => (
              <View key={k} style={styles.detailRow}>
                <Text style={styles.meta}>{k}</Text>
                <Text style={styles.detailValue}>{v}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
      {extras?.note ? (
        <View testID="odoo-record-note">
          <SectionTitle>{quote ? 'Terms and notes' : 'Notes'}</SectionTitle>
          <Text style={styles.noteText}>{extras.note}</Text>
        </View>
      ) : null}

      {canEmail ? (
        confirm ? (
          <View style={styles.stack} testID="odoo-record-email-confirm">
            <Text style={styles.detail}>
              Email {confirm} Odoo's {what} {rec.name} ({formatMoney(rec.total)})?
            </Text>
            <Action label={`Send to ${confirm}`} primary disabled={busy} onPress={send} testID="odoo-record-email-send" />
            <Action label="Cancel" onPress={() => setConfirm(null)} testID="odoo-record-email-cancel" />
          </View>
        ) : (
          <Action label={busy ? 'Working...' : `Email the ${what}`} disabled={busy} onPress={ask} testID="odoo-record-email" />
        )
      ) : null}
      {emailed ? (
        <Text style={emailed.state === 'failed' ? styles.error : styles.detail} testID="odoo-record-emailed">
          {emailedText(emailed)}
        </Text>
      ) : null}
      {error ? <Text style={styles.error} testID="odoo-record-error">{error}</Text> : null}
      {kind === 'invoices' && media && canEmail ? <Action label={pdfBusy ? 'Getting the PDF...' : 'Open PDF'} disabled={pdfBusy} onPress={openPdf} testID="odoo-record-pdf" /> : null}
      {job ? <Action label="Open the job" onPress={() => router.push({ pathname: '/job/[id]', params: { id: job.id } })} testID="odoo-record-job" /> : null}

      {extras ? (
        <View testID="odoo-record-files">
          <OdooFiles targets={[{ model, id: rec.id }]} mine={[]} hideEmpty title="Files in Odoo" />
        </View>
      ) : null}

      {canCredit ? (
        <Pressable
          onPress={() => (armed === 'credit' ? run(async () => void (await voidInvoice(client, rec.id, 'Credit note from the phone'))) : setArmed('credit'))}
          accessibilityRole="button"
          disabled={busy}
          testID="odoo-record-credit"
          style={({ pressed }) => [styles.button, armed === 'credit' && styles.armed, pressed && styles.pressed]}
        >
          <Text style={[styles.buttonText, armed === 'credit' && styles.armedText]}>{armed === 'credit' ? 'Tap again to make a credit note in Odoo' : 'Credit note'}</Text>
        </Pressable>
      ) : null}
      {quote && extras && (state === 'draft' || state === 'sent' || state === 'sale') && extras.invoices.length === 0 ? (
        <Pressable
          onPress={() => (armed === 'cancel' ? run(async () => { await cancelQuote(client, rec.id); }) : setArmed('cancel'))}
          accessibilityRole="button"
          disabled={busy}
          testID="odoo-record-cancel"
          style={({ pressed }) => [styles.button, armed === 'cancel' && styles.armed, pressed && styles.pressed]}
        >
          <Text style={[styles.buttonText, armed === 'cancel' && styles.armedText]}>{armed === 'cancel' ? 'Tap again to cancel this quote in Odoo' : 'Cancel quote'}</Text>
        </Pressable>
      ) : null}
      <Action label="Open in Odoo" onPress={() => Linking.openURL(odooWebLink(client.session.url, model, rec.id)).catch(() => undefined)} testID="odoo-record-open" />
    </View>
  );
}

function LinkRow({ label, detail, warn, onPress, styles, testID }: { label: string; detail: string; warn?: boolean; onPress: () => void; styles: ReturnType<typeof useStyles>; testID?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}, ${detail}`} testID={testID} style={styles.linkRow}>
      <Text style={styles.lineText}>{label}</Text>
      <Text style={[styles.meta, warn && styles.warnText]}>{detail} ›</Text>
    </Pressable>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(10) },
  title: { fontSize: type.value, fontWeight: '800', color: colors.text },
  chipRow: { flexDirection: 'row' },
  chip: { fontSize: fs(13), fontWeight: '800', letterSpacing: 0.4, textTransform: 'uppercase', color: colors.text, backgroundColor: colors.card, borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(10), paddingVertical: sp(4), borderRadius: radius.pill, overflow: 'hidden' },
  chipWarn: { color: colors.stop, borderColor: colors.stop },
  customer: { fontSize: type.body, fontWeight: '800', color: colors.text },
  meta: { fontSize: fs(15), fontWeight: '600', color: colors.muted },
  detail: { fontSize: type.body, fontWeight: '700', color: colors.text },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: sp(12) },
  detailValue: { flex: 1, textAlign: 'right', fontSize: type.body, fontWeight: '700', color: colors.text },
  noteText: { fontSize: type.body, color: colors.text },
  warnText: { color: colors.stop },
  error: { fontSize: type.body, fontWeight: '800', color: colors.stop },
  card: { padding: sp(14), gap: sp(8), borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.border, backgroundColor: colors.card, minHeight: touch.min },
  heading: { fontSize: fs(15), fontWeight: '800', letterSpacing: 0.5, color: colors.muted, marginTop: sp(4) },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: sp(12) },
  lineLabel: { flex: 1 },
  lineText: { fontSize: type.body, color: colors.text },
  lineValue: { fontSize: type.body, fontWeight: '800', color: colors.text },
  total: { fontSize: type.value, fontWeight: '800', color: colors.text },
  linkRow: { minHeight: touch.min, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(12) },
  input: { minHeight: touch.min, borderRadius: rad(10), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(14), fontSize: type.body, fontWeight: '700', color: colors.text, backgroundColor: colors.bg },
  button: { minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: sp(12), backgroundColor: colors.card },
  buttonText: { fontSize: type.body, fontWeight: '800', color: colors.text },
  armed: { backgroundColor: colors.stop, borderColor: colors.stop },
  armedText: { color: colors.onStop },
  pressed: { opacity: 0.8 },
}));
