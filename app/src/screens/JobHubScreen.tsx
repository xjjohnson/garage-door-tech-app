import { router } from 'expo-router';
import { useCanMoveVisits, useTech } from '../lib/useDepartments';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Modal, Pressable, View } from 'react-native';
import { Text } from '../components/AppText';
import { Action, NavRow, Pill } from '../components/Buttons';
import { Icon } from '../components/Icon';
import { JobOptions } from '../components/JobOptions';
import { Dock, PageHeading } from '../components/Page';
import { JobExtras } from '../components/JobExtras';
import { CustomerBadgeLine, HouseCard, useHouseHistory } from '../components/HouseHistory';
import { JobParts } from '../components/JobParts';
import { PermitCard } from '../components/PermitCard';
import { useElectricalTools } from '../lib/industry';
import { CloseNeeds } from '../components/CloseNeeds';
import { OdooNotes } from '../components/OdooNotes';
import { jobAddress, useJobCustomer } from './JobAddressScreen';
import { checkCounts } from '../lib/inspection';
import { photosFor } from '../lib/attachments';
import { loadHousePhoto, savedHousePhoto } from '../lib/housePhoto';
import { balance, invoiceLabel, invoiceStatus, STATUS_LABEL } from '../lib/invoices';
import { Job, jobName, phoneLink } from '../lib/jobs';
import { jobInvoice, jobSteps, nextStep, onSiteFor, smsLink, StepId } from '../lib/jobSteps';
import { log } from '../lib/log';
import { formatMoney } from '../lib/prices';
import { dayLabel, formatTime, mapsLink, onMyWayText, windowLabel } from '../lib/schedule';
import { useSchedule } from '../lib/useSchedule';
import { currentTotals, hasPriced, signedNow, subtotal } from '../lib/ticket';
import { useInvoices } from '../lib/useInvoices';
import { houseOf, NoteTarget } from '../lib/odooNotes';
import { useJobs } from '../lib/useJobs';
import { useOdoo } from '../lib/useOdoo';
import { JobBilling } from '../components/JobBilling';
import { useAttachments } from '../lib/useAttachments';
import { SignatureSheet } from '../components/SignaturePad';
import { signatureFor } from '../lib/attachments';
import { signaturePng } from '../lib/signaturePng';
import { sendJobSignature } from '../lib/odooJobs';
import { EtaPicker } from '../components/EtaPicker';
import { colors, layouts, radius, touch, type, bw, fs, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

type Tab = 'overview' | 'work' | 'photos' | 'notes';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'work', label: 'Work' },
  { id: 'photos', label: 'Photos' },
  { id: 'notes', label: 'Notes' },
];

const STATUS_BUTTONS: [StepId, string][] = [
  ['onMyWay', 'On my way'],
  ['arrived', 'Arrived'],
  ['work', 'Work done'],
  ['paid', 'Paid'],
];

const open = (url: string | undefined) => url && Linking.openURL(url).catch(() => undefined);

/** The picture for the top of the job: the house's in Odoo, else the last photo taken on this phone for the job. */
function useHousePhoto(job: Job | undefined, address: string, partnerId: number | undefined): string | undefined {
  const { client } = useOdoo();
  const attachments = useAttachments();
  const orderId = job?.odooJob?.model === 'fsm.order' ? job.odooJob.id : undefined;
  const { house } = useHouseHistory(orderId, { partnerId, address });
  const [uri, setUri] = useState<string | undefined>();
  const locationId = house?.locationId;
  useEffect(() => {
    setUri(undefined);
    if (!orderId) return;
    let live = true;
    const key = `${client ? `${client.session.url}|${client.session.db}` : ''}|${orderId}`;
    (async () => {
      const kept = await savedHousePhoto(key);
      if (live && kept) setUri((u) => u ?? kept.uri);
      if (!client || locationId === undefined) return;
      const now = await loadHousePhoto(client, key, orderId, locationId || undefined);
      if (live && now) setUri(now);
    })().catch((e) => log.warn('odoo', `house photo: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      live = false;
    };
  }, [client, orderId, locationId]);
  const mine = job ? photosFor(attachments, job.id) : [];
  return uri ?? mine[mine.length - 1]?.uri;
}

/**
 * One job, start to finish. The bar at the bottom shows where it is
 * and moves it along: On my way, Arrived, Work done, Paid. Everything else about the job is one tap away.
 */
export function JobHubScreen({ id, startTab = 'overview', now = Date.now }: { id: string; startTab?: Tab; now?: () => number }) {
  const styles = useStyles();
  const { jobs, loaded, setStep, setStatus, setWorkSignatureSent, setPermit } = useJobs();
  const electrical = useElectricalTools();
  const attachments = useAttachments();
  const [signing, setSigning] = useState(false);
  const { invoices, business } = useInvoices();
  const { appointments } = useSchedule();
  const tech = useTech();
  const canMove = useCanMoveVisits();
  const [, tick] = useState(0);
  // Which text the minutes picker is for: the On my way button, or an ETA update.
  const [etaPick, setEtaPick] = useState<false | 'omw' | 'eta'>(false);
  const [tab, setTab] = useState<Tab>(startTab);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);

  const job = jobs.find((j) => j.id === id);
  const customer = useJobCustomer(job);
  const photo = useHousePhoto(job, job ? jobAddress(job, customer) : '', customer?.odooId);
  if (!job) return <Text style={styles.note}>{loaded ? "That job isn't saved on this phone any more." : 'Loading...'}</Text>;

  const visit = appointments.filter((a) => a.jobId === job.id && a.status === 'booked').sort((a, b) => a.start - b.start)[0];
  const steps = jobSteps(job, invoices);
  const next = nextStep(steps);
  const inv = jobInvoice(job, invoices);
  const site = onSiteFor(job.steps?.arrivedAt, now(), job.steps?.workDoneAt);
  const tel = phoneLink(job.phone);
  const maps = mapsLink(jobAddress(job, customer));

  const go = (step: StepId) => {
    log.info('job', `${job.id} step ${step}`);
    switch (step) {
      case 'onMyWay': {
        // With a phone number, ask how many minutes away first; the step is marked when they pick.
        if (smsLink(job.phone, '')) setEtaPick('omw');
        else setStep(job.id, 'onMyWayAt', now());
        return;
      }
      case 'arrived':
        setStep(job.id, 'arrivedAt', now());
        setTab('work');
        return;
      case 'inspect':
        router.push({ pathname: '/inspection/[id]', params: { id: job.id } });
        return;
      case 'quote':
        router.push({ pathname: '/ticket/[id]', params: { id: job.id } });
        return;
      case 'work':
        // With a ticket, Create invoice there marks the work done and makes the invoice.
        if (job.ticket?.lines.length && !inv) router.push({ pathname: '/ticket/[id]', params: { id: job.id } });
        else askWorkDone();
        return;
      case 'paid':
        if (inv) router.push({ pathname: '/invoice/[id]', params: { id: inv.id } });
        else router.push({ pathname: '/ticket/[id]', params: { id: job.id } });
        return;
    }
  };

  // The Work done button always works: the job is done and closed (it leaves Home) even when there is no
  // invoice yet or the customer hasn't paid or approved. The invoice is made later from the Ticket; Paid is its own step.
  // Tapping Work done asks the customer to sign that the work is done (Skip closes the job without one).
  const askWorkDone = () => (job.steps?.workDoneAt ? workDone() : setSigning(true));
  const workDone = () => {
    log.info('job', `${job.id} work done`);
    if (!job.steps?.workDoneAt) setStep(job.id, 'workDoneAt', now());
    if (job.status !== 'done') setStatus(job.id, 'done');
  };

  const canBook = !visit || canMove;
  const toVisit = () => router.push({ pathname: '/schedule', params: { job: job.id, back: '1' } });
  const visitCard = (
    <Pressable disabled={!canBook} onPress={toVisit} accessibilityRole="button" testID="job-visit" style={({ pressed }) => [styles.card, styles.flush, pressed && styles.pressed]}>
      {visit?.windowMinutes ? <Text style={styles.band}>Arrive {windowLabel(visit)}</Text> : null}
      <View style={[styles.between, styles.pad]}>
        <View style={styles.grow}>
          <Text style={styles.name}>{visit ? (visit.windowMinutes ? dayLabel(visit.start, now()) : `${dayLabel(visit.start, now())} ${windowLabel(visit)}`) : 'Not booked yet'}</Text>
          {visit ? null : <Text style={styles.sub}>Book a time</Text>}
        </View>
        {canBook ? <Text style={styles.link}>{visit ? 'Change' : 'Book'}</Text> : null}
      </View>
    </Pressable>
  );
  const etaPicker = (
    <EtaPicker
      testID={etaPick === 'omw' ? 'job-omw' : 'job-eta-pick'}
      onPick={(m) => {
        if (etaPick === 'omw') setStep(job.id, 'onMyWayAt', now());
        setEtaPick(false);
        open(smsLink(job.phone, onMyWayText({ name: job.customer }, business, m, etaPick === 'eta' ? 'eta' : undefined)));
      }}
    />
  );
  const quoted = job.ticket ? currentTotals(job.ticket)?.total ?? subtotal(job.ticket) : 0;
  const owed = inv ? balance(inv) : quoted;

  const status = job.status === 'done' && steps.every((x) => x.done) ? 'Finished' : site ? `On site ${site}` : job.steps?.workDoneAt ? 'Work done' : job.status === 'done' ? 'Closed' : job.steps?.onMyWayAt ? `On the way since ${formatTime(job.steps.onMyWayAt)}` : 'Not started';
  const address = jobAddress(job, customer);
  const priced = !!job.ticket && [job.ticket, ...(job.estimates ?? []).filter((t) => !t.declinedAt)].some(hasPriced);
  const signed = !!job.ticket && !!signedNow(job.ticket);
  const canText = !!smsLink(job.phone, '');
  const overview = tab === 'overview';
  const toggleDone = () => setStatus(job.id, job.status === 'done' ? 'open' : 'done');

  return (
    <View style={styles.stack} testID="job-hub">
      <PageHeading title={overview ? 'Job' : jobName(job)} tag={overview ? undefined : status} photo={overview ? photo : undefined} onMenu={() => setMenu(true)} />
      {overview ? (
        <View style={styles.top} testID="job-hero">
          <View style={styles.between}>
            <Text style={[styles.sub, styles.grow]} testID="job-hub-what">{[job.odooJob ? `Job ${job.odooJob.name}` : '', job.what].filter(Boolean).join(' · ')}</Text>
            <Text style={styles.statusChip} testID="job-hub-status">{status}</Text>
          </View>
          <Text style={styles.title} accessibilityRole="header" testID="job-hub-title">
            {jobName(job)}
          </Text>
          <View style={styles.pills}>
            {inv ? (
              <Pill on label="Open invoice" onPress={() => router.push({ pathname: '/invoice/[id]', params: { id: inv.id } })} testID="job-top-invoice" />
            ) : priced ? (
              <>
                <Pill on label="Present" hint="Shows the customer their estimate" onPress={() => router.push({ pathname: '/ticket-show/[id]', params: { id: job.id } })} testID="job-present" />
                <Pill on label="Send" hint="Emails the estimate" onPress={() => router.push({ pathname: '/ticket/[id]', params: { id: job.id, send: '1' } })} testID="job-send" />
                {signed ? null : <Pill on label="Approve" hint="Opens the estimate for the customer to sign" onPress={() => router.push({ pathname: '/ticket-show/[id]', params: { id: job.id, sign: '1' } })} testID="job-approve" />}
              </>
            ) : (
              <Pill on label="Start the ticket" onPress={() => router.push({ pathname: '/ticket/[id]', params: { id: job.id } })} testID="job-start-ticket" />
            )}
          </View>
        </View>
      ) : null}
      {layouts.jobDetail === 'directions' && maps && overview ? <Action primary label="Go · Directions" onPress={() => open(maps)} testID="job-go" /> : null}
      {layouts.jobDetail === 'billing' ? (
        <View style={styles.moneyRow} testID="job-money">
          <View style={styles.money}><Text style={styles.moneyLabel}>QUOTE</Text><Text style={styles.moneyValue}>{quoted > 0 ? formatMoney(quoted) : '–'}</Text></View>
          <View style={styles.money}><Text style={styles.moneyLabel}>PAID</Text><Text style={styles.moneyValue}>{formatMoney(inv ? Math.max(0, inv.total - balance(inv)) : 0)}</Text></View>
          <View style={styles.money}><Text style={styles.moneyLabel}>OWED</Text><Text style={[styles.moneyValue, owed > 0 && styles.moneyOwed]} testID="job-owed">{formatMoney(owed)}</Text></View>
        </View>
      ) : null}
      {layouts.jobDetail === 'billing' ? (
        <View style={styles.row}>
          <Action label={inv ? 'Open invoice' : 'Open ticket'} grow onPress={() => (inv ? router.push({ pathname: '/invoice/[id]', params: { id: inv.id } }) : router.push({ pathname: '/ticket/[id]', params: { id: job.id } }))} testID="job-billing-open" />
        </View>
      ) : null}

      <View style={styles.tabs} accessibilityRole="tablist" testID="job-tabs">
        {TABS.map((t) => (
          <Pressable key={t.id} onPress={() => setTab(t.id)} accessibilityRole="tab" accessibilityState={{ selected: tab === t.id }} testID={`job-tab-${t.id}`} style={[styles.tab, tab === t.id && styles.tabOn]}>
            <Text style={[styles.tabText, tab === t.id && styles.tabTextOn]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      {tab === 'overview' ? (
        <>

      {visitCard}
      {layouts.jobDetail === 'assign' && !tech ? <Action label="Reassign or reschedule" onPress={toVisit} testID="job-reassign" /> : null}
      <View style={[styles.card, styles.pad]} testID="job-customer">
        <Text style={styles.name}>{jobName(job)}</Text>
        {tel || canText ? (
          <View style={styles.row}>
            {tel ? <Soft icon="phone" label="Call" onPress={() => open(tel)} testID="job-call" /> : null}
            {canText ? <Soft icon="chat" label="Text" onPress={() => open(smsLink(job.phone, ''))} testID="job-text" /> : null}
            {canText ? <Soft icon="clock" label="ETA" onPress={() => setEtaPick((v) => (v === 'eta' ? false : 'eta'))} testID="job-eta" /> : null}
          </View>
        ) : null}
        {etaPick === 'eta' ? etaPicker : null}
        <View style={[styles.between, styles.ruled]}>
          <Pressable disabled={!customer?.odooId} onPress={() => router.push({ pathname: '/job-address/[id]', params: { id: job.id } })} accessibilityRole="button" accessibilityHint="Change the address" testID="job-open-address" style={({ pressed }) => [styles.grow, styles.tall, pressed && styles.pressed]}>
            <Text style={styles.body}>{address || 'No address'}</Text>
            {customer?.odooId ? <Text style={styles.link}>Change</Text> : null}
          </Pressable>
          {maps ? (
            <Pressable onPress={() => open(maps)} accessibilityRole="button" accessibilityLabel="Directions" testID="job-directions" style={({ pressed }) => [styles.round, pressed && styles.pressed]}>
              <Icon name="pin" size={24} color={colors.text} />
            </Pressable>
          ) : null}
        </View>
        {job.customerId ? (
          <Pressable onPress={() => router.push({ pathname: '/customer/[id]', params: { id: job.customerId! } })} accessibilityRole="button" testID="job-open-customer" style={({ pressed }) => [styles.between, styles.ruled, styles.tall, pressed && styles.pressed]}>
            <View style={styles.grow}>
              <Text style={styles.body}>Customer history</Text>
              <CustomerBadgeLine partnerId={customer?.odooId} testID="job-badge" />
            </View>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
        ) : null}
      </View>
      {job.odooJob?.model === 'fsm.order' ? <HouseCard orderId={job.odooJob.id} partnerId={customer?.odooId} address={address} now={now} /> : null}
        <JobExtras job={job} partnerId={customer?.odooId} />
        </>
      ) : null}
      {tab === 'work' ? (
        <>
      <JobOptions job={job} now={now} />
      <View style={[styles.card, styles.rowCard]}>
      <NavRow
        bare
        label="Inspection"
        detail={job.inspection ? `${checkCounts(job.inspection).done} of ${checkCounts(job.inspection).total} checked · ${checkCounts(job.inspection).fix} flagged` : 'Checklist, photos and signature'}
        href={{ pathname: '/inspection/[id]', params: { id: job.id } }}
        testID="job-open-inspection"
      />
      </View>
      {electrical || job.permit ? <PermitCard what={job.what} permit={job.permit} onChange={(p) => setPermit(job.id, p)} /> : null}
      <JobParts jobId={job.id} />
      {inv ? (
        <NavRow
          label={invoiceLabel(inv)}
          detail={`${STATUS_LABEL[invoiceStatus(inv)]}${balance(inv) > 0 ? ` · ${formatMoney(balance(inv))} owed` : ''}`}
          href={{ pathname: '/invoice/[id]', params: { id: inv.id } }}
          testID="job-open-invoice"
        />
      ) : null}
      {job.odooJob?.model === 'fsm.order' ? <JobBilling fsmOrderId={job.odooJob.id} skipInvoiceId={inv?.odoo?.id} /> : null}
      <CloseNeeds job={job} />
      <View style={styles.row}>
        {job.steps?.workDoneAt ? <Action label="Undo work done" grow onPress={() => {
          setStep(job.id, 'workDoneAt', undefined);
          if (job.status === 'done') setStatus(job.id, 'open');
        }} testID="job-undo-work" /> : null}
        <Action label={job.status === 'done' ? 'Reopen job' : 'Close job'} grow onPress={toggleDone} testID="job-close" />
      </View>
        </>
      ) : null}
      {tab === 'photos' ? (
        <>
      <NavRow label="Photos & files" detail="Before, after and Odoo files" href={{ pathname: '/photos/[id]', params: { id: job.id } }} testID="job-open-photos" />
        </>
      ) : null}
      {tab === 'notes' ? (
        <>
      {job.notes ? (
        <View style={styles.card}>
          <Text style={styles.label}>Notes</Text>
          <Text style={styles.body}>{job.notes}</Text>
        </View>
      ) : null}

      {job.odooJob ? <JobNotes job={job.odooJob} now={now} /> : null}

        </>
      ) : null}
      {/* The four steps are the bottom bar, the one place to move the job along. Inspection and Ticket are rows on the Work tab. */}
      <Dock>
        {etaPick === 'omw' ? etaPicker : null}
        {!next ? (
          <Text style={styles.done} testID="job-finished">
            Job finished and paid.
          </Text>
        ) : null}
        <View style={styles.statusRow} accessibilityRole="list" testID="job-steps">
          {STATUS_BUTTONS.map(([id, label]) => {
            const st = steps.find((x) => x.id === id)!;
            const isNext = !st.done && (next?.id === id || (id === 'work' && (next?.id === 'inspect' || next?.id === 'quote')));
            const at = id === 'onMyWay' ? job.steps?.onMyWayAt : id === 'arrived' ? job.steps?.arrivedAt : id === 'work' ? job.steps?.workDoneAt : undefined;
            return (
              <Pressable
                key={id}
                onPress={() => (id === 'work' ? askWorkDone() : go(id))}
                accessibilityRole="button"
                accessibilityLabel={`${label}, ${st.done ? 'done' : isNext ? 'next' : 'not yet'}`}
                testID={`job-step-${id}`}
                style={({ pressed }) => [styles.statusBtn, st.done && styles.statusDone, isNext && styles.statusNext, pressed && styles.statusPressed]}
              >
                <Text style={[styles.statusText, isNext && styles.statusTextNext, st.done && styles.statusTextDone]} numberOfLines={1} adjustsFontSizeToFit>
                  {st.done ? '✓ ' : ''}
                  {label}
                </Text>
                {st.done && at ? <Text style={styles.statusTime}>{formatTime(at)}</Text> : null}
              </Pressable>
            );
          })}
        </View>
      </Dock>
      <Modal visible={menu} transparent animationType="fade" onRequestClose={() => setMenu(false)}>
        <Pressable style={styles.backdrop} onPress={() => setMenu(false)} accessibilityLabel="Close" testID="job-menu-close">
          <View style={styles.sheet} testID="job-menu">
            {canBook ? <Action label={visit ? 'Change the visit' : 'Book a time'} onPress={() => { setMenu(false); toVisit(); }} testID="job-menu-visit" /> : null}
            {customer?.odooId ? <Action label="Change the address" onPress={() => { setMenu(false); router.push({ pathname: '/job-address/[id]', params: { id: job.id } }); }} testID="job-menu-address" /> : null}
            <Action label="Photos & files" onPress={() => { setMenu(false); router.push({ pathname: '/photos/[id]', params: { id: job.id } }); }} testID="job-menu-photos" />
            <Action label={job.status === 'done' ? 'Reopen job' : 'Close job'} onPress={() => { setMenu(false); toggleDone(); }} testID="job-menu-done" />
          </View>
        </Pressable>
      </Modal>
      <SignatureSheet
        visible={signing}
        title="Work done"
        agreement="Work completed to my satisfaction."
        initialName={job.customer}
        onCancel={() => setSigning(false)}
        skipLabel="Skip, customer not here"
        onSkip={() => {
          setSigning(false);
          workDone();
        }}
        onSave={(sig) => {
          attachments.sign({ for: 'work', refId: job.id, ...sig });
          setSigning(false);
          workDone();
        }}
      />
      <WorkSignatureSync job={job} onSent={(sigId) => setWorkSignatureSent(job.id, sigId)} />
    </View>
  );
}

/** Saves the work-done signature on the job in Odoo (its signature picture), once; waits while offline. */
function WorkSignatureSync({ job, onSent }: { job: Job; onSent: (sigId: string) => void }) {
  const { client } = useOdoo();
  const attachments = useAttachments();
  const sig = signatureFor(attachments, 'work', job.id);
  const pending = !!client && !!sig && !!job.odooJob && job.workSignatureSent !== sig.id;
  useEffect(() => {
    if (!pending || !client || !sig) return;
    let live = true;
    sendJobSignature(client, job.odooJob, signaturePng(sig), { name: sig.name, at: sig.at }).then((ok) => {
      // No signature field in this Odoo: mark it done too, so it isn't tried again on every visit.
      if (live && (ok || job.odooJob?.model !== 'fsm.order')) onSent(sig.id);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, sig?.id]);
  return null;
}

/** The job's notes in Odoo, and the house's (the Field Service location), which every visit there shares. */
function JobNotes({ job, now }: { job: NonNullable<Job['odooJob']>; now: () => number }) {
  const { client } = useOdoo();
  const [house, setHouse] = useState<NoteTarget | null>(null);
  useEffect(() => {
    if (!client) return;
    houseOf(client, job)
      .then(setHouse)
      .catch(() => undefined);
  }, [client, job]);
  const target = useMemo<NoteTarget>(() => ({ model: job.model, id: job.id }), [job.model, job.id]);
  return (
    <>
      <OdooNotes target={target} title="Job notes" now={now} testID="job-notes" />
      {house ? <OdooNotes target={house} title="House notes" now={now} testID="house-notes" /> : null}
    </>
  );
}

/** A soft button with its icon beside the name. */
function Soft({ icon, label, onPress, testID }: { icon: 'phone' | 'chat' | 'clock'; label: string; onPress: () => void; testID: string }) {
  const styles = useStyles();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={testID} style={({ pressed }) => [styles.soft, pressed && styles.pressed]}>
      <Icon name={icon} size={20} color={colors.text} />
      <Text style={styles.softText}>{label}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles(() => ({
  moneyRow: { flexDirection: 'row', gap: sp(8) },
  money: { flex: 1, padding: sp(10), borderRadius: radius.card, borderWidth: bw(1), borderColor: colors.line, backgroundColor: colors.card },
  moneyLabel: { fontSize: fs(12), fontWeight: '800', letterSpacing: 0.5, color: colors.muted },
  moneyValue: { fontSize: fs(20), fontWeight: '800', color: colors.text },
  moneyOwed: { color: colors.warn },
  stack: { gap: sp(12) },
  tabs: { flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: colors.line },
  tab: { paddingHorizontal: sp(8), minHeight: touch.min, justifyContent: 'center', borderBottomWidth: 4, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: colors.selected },
  tabText: { fontSize: type.body, fontWeight: '700', color: colors.muted },
  tabTextOn: { color: colors.selected, fontWeight: '800' },
  row: { flexDirection: 'row', gap: sp(8) },
  top: { gap: sp(8) },
  between: { flexDirection: 'row', alignItems: 'center', gap: sp(10) },
  grow: { flex: 1 },
  tall: { minHeight: touch.min, justifyContent: 'center' },
  pad: { padding: sp(14), gap: sp(10) },
  flush: { padding: 0, gap: 0, overflow: 'hidden' },
  rowCard: { paddingVertical: 0 },
  ruled: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: sp(8) },
  band: { backgroundColor: colors.info, color: colors.text, fontSize: type.body, fontWeight: '800', textAlign: 'center', paddingVertical: sp(10) },
  link: { fontSize: fs(16), fontWeight: '800', color: colors.selected },
  chevron: { fontSize: type.big, fontWeight: '700', color: colors.muted },
  round: { width: touch.min, height: touch.min, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.info },
  soft: { flex: 1, minHeight: touch.min, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: sp(6), borderRadius: radius.pill, backgroundColor: colors.bg },
  softText: { fontSize: type.body, fontWeight: '800', color: colors.text },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: sp(8) },
  pressed: { opacity: 0.7 },
  backdrop: { flex: 1, backgroundColor: colors.backdrop, justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: sp(16), paddingBottom: sp(32), gap: sp(10) },
  statusChip: { fontSize: fs(14), fontWeight: '800', color: colors.text, backgroundColor: colors.info, paddingHorizontal: sp(10), paddingVertical: sp(4), borderRadius: 8, overflow: 'hidden' },
  title: { fontSize: fs(26), fontWeight: '800', color: colors.text },
  name: { fontSize: fs(19), fontWeight: '800', color: colors.text },
  sub: { fontSize: fs(16), fontWeight: '600', color: colors.muted },
  statusRow: { flexDirection: 'row', gap: sp(6) },
  statusBtn: { flex: 1, minHeight: touch.min, alignItems: 'center', justifyContent: 'center', paddingHorizontal: sp(4), borderRadius: radius.field, backgroundColor: colors.card, borderWidth: bw(1.5), borderColor: colors.line },
  statusDone: { backgroundColor: colors.info, borderColor: colors.info },
  statusNext: { backgroundColor: colors.selected, borderColor: colors.selected },
  statusPressed: { opacity: 0.8 },
  statusText: { alignSelf: 'stretch', textAlign: 'center', fontSize: fs(15), fontWeight: '800', color: colors.text },
  statusTextNext: { color: colors.onSelected },
  statusTextDone: { color: colors.selected },
  statusTime: { fontSize: fs(12), fontWeight: '700', color: colors.muted },
  done: { fontSize: type.body, fontWeight: '800', color: colors.ok, minHeight: touch.min, textAlignVertical: 'center' },
  card: { backgroundColor: colors.card, borderRadius: radius.card, padding: sp(14), gap: sp(4), borderWidth: bw(1), borderColor: colors.line },
  label: { fontSize: fs(15), fontWeight: '800', color: colors.muted },
  body: { fontSize: type.body, fontWeight: '600', color: colors.text },
  note: { fontSize: type.body, color: colors.muted },
}));
