import type { Business } from '../lib/invoices';
import { router } from 'expo-router';
import { AddressSuggestions } from '../components/AddressSuggestions';
import { EtaPicker } from '../components/EtaPicker';
import { KeyboardBackdrop } from '../components/KeyboardBackdrop';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { ChipOption, ChipRow, SectionTitle } from '../components/controls';
import { MonthCalendar, visitCounts } from '../components/MonthCalendar';
import { Dock } from '../components/Page';
import { suggestCustomers } from '../lib/customers';
import { textLink } from '../lib/followups';
import { formatMiles } from '../lib/geocode';
import { nearDays } from '../lib/routeDays';
import { useGeocode } from '../lib/useGeocode';
import { phoneLink } from '../lib/jobs';
import { addDays, Appointment, dayLabel, formatTime, freeGaps, mapsLink, onDay, onMyWayText, overlaps, reminderText, slotsFor, startOfDay, upcoming, windowLabel } from '../lib/schedule';
import { useFsmTemplates } from '../lib/useFsmTemplates';
import { useCustomers } from '../lib/useCustomers';
import { useCanMoveVisits, useTech } from '../lib/useDepartments';
import { useOdoo } from '../lib/useOdoo';
import type { OdooTask, OdooUser } from '../lib/odoo';
import { WorkerPicks } from '../components/WorkerPicks';
import { busyAt, lanesOf, loadLine, suggestWorker } from '../lib/workerLoad';
import { useInvoices } from '../lib/useInvoices';
import { useJobs } from '../lib/useJobs';
import { NewAppointment, useSchedule } from '../lib/useSchedule';
import { useVisits } from '../lib/useVisits';
import { colors, radius, shadow, touch, type, bw, fs, rad, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

const WHAT_FALLBACK = ['Broken spring', 'Tune-up', 'Opener', 'Off track', 'Cables', 'Estimate', 'Other'];
/** The arrival window given to the customer; 3 hours unless changed. 0 is the exact time. */
const DEFAULT_WINDOW = 180;
const WINDOWS: ChipOption<number>[] = [0, 60, 120, 180, 240].map((m) => ({ label: m === 0 ? 'Exact time' : `${m / 60} hr`, value: m }));
const LENGTHS: ChipOption<number>[] = [30, 60, 90, 120].map((m) => ({ label: m < 60 ? `${m} min` : `${m / 60} hr`.replace('1.5 hr', '1½ hr'), value: m }));

/** The next booked visit or two, at the top of Jobs. */
export function NextVisits({ now = Date.now }: { now?: () => number }) {
  const styles = useStyles();
  const { appointments } = useSchedule();
  const t = now();
  const next = upcoming(appointments, t, 2);
  return (
    <Pressable onPress={() => router.push('/schedule')} accessibilityRole="button" testID="open-schedule" style={({ pressed }) => [styles.button, styles.left, pressed && styles.pressed]}>
      <Text style={styles.buttonText}>Schedule</Text>
      {next.map((a) => (
        <Text key={a.id} style={styles.meta} numberOfLines={1}>
          {dayLabel(a.start, t)} {windowLabel(a)} · {a.name || a.address}
        </Text>
      ))}
      {next.length === 0 ? <Text style={styles.meta}>Nothing booked</Text> : null}
    </Pressable>
  );
}

/**
 * Visits by day. Book one with big buttons for the day and time, then on the
 * day: directions, an "on my way" text, call, and mark done.
 */
export function ScheduleScreen({ now = Date.now, bookFor, forJob, goBack }: { now?: () => number; bookFor?: string; forJob?: string; /** Go back to the job once its visit is saved or left alone. */ goBack?: boolean }) {
  const styles = useStyles();
  const { add, setStatus, update } = useSchedule();
  const appointments = useVisits();
  const { jobs, loaded: jobsLoaded } = useJobs();
  /** The visit being moved, when booking for a job that already has one. */
  const [editing, setEditing] = useState<string | null>(null);
  // Moving or cancelling a visit is dispatch's job. A plain tech still sees their visits and can book new ones.
  const canMove = useCanMoveVisits();
  const openedFor = useRef<string | null>(null);
  const leave = () => {
    setBooking(null);
    setEditing(null);
    if (goBack && forJob && router.canGoBack()) router.back();
  };
  const { customers } = useCustomers();
  const { business } = useInvoices();
  const today = startOfDay(now());
  const [day, setDay] = useState(today);
  const [booking, setBooking] = useState<NewAppointment | null>(null);
  const list = onDay(appointments, day);
  // Visits in time order with the open stretches between them, so a free time can be booked with a tap.
  const gaps = freeGaps(appointments, day, { after: day === today ? now() : undefined });
  const rows = [...list.map((a) => ({ kind: 'visit' as const, a, at: a.start })), ...gaps.map((g) => ({ kind: 'gap' as const, ...g, at: g.start }))].sort((x, y) => x.at - y.at);
  // The month on show follows the picked day; the arrows move it by themselves.
  const [shown, setShown] = useState(day);
  const counts = useMemo(() => visitCounts(appointments.filter((a) => a.status === 'booked').map((a) => a.start)), [appointments]);
  const pickDay = (d: number) => {
    setDay(d);
    setShown(d);
  };
  const moveMonth = (delta: number) => {
    const d = new Date(shown);
    setShown(new Date(d.getFullYear(), d.getMonth() + delta, 1).getTime());
  };

  /** Opens the booking sheet on this visit, so its day, time and length can change. */
  const reschedule = (a: Appointment) => {
    if (!canMove) return;
    setEditing(a.id);
    setBooking({ start: a.start, minutes: a.minutes, windowMinutes: a.windowMinutes ?? 0, name: a.name, address: a.address, phone: a.phone || customers.find((c) => c.id === a.customerId)?.phone || '', what: a.what, ...(a.jobId ? { jobId: a.jobId } : {}), ...(a.customerId ? { customerId: a.customerId } : {}) });
  };

  useEffect(() => {
    if (!bookFor) return;
    if (bookFor === 'new') {
      setBooking(blank(today));
      return;
    }
    const c = customers.find((x) => x.id === bookFor);
    if (c) setBooking(blank(today, { customerId: c.id, name: c.name, address: c.address, phone: c.phone }));
  }, [bookFor, customers, today]);

  useEffect(() => {
    if (!forJob || openedFor.current === forJob) return;
    const j = jobs.find((x) => x.id === forJob);
    if (!j) return;
    const v = appointments.find((a) => a.jobId === j.id && a.status === 'booked');
    if (v && !canMove) return;
    openedFor.current = forJob;
    if (v) {
      setEditing(v.id);
      setDay(startOfDay(v.start));
      setBooking({ start: v.start, minutes: v.minutes, windowMinutes: v.windowMinutes ?? 0, name: v.name, address: v.address, phone: v.phone, what: v.what, jobId: v.jobId, ...(v.customerId ? { customerId: v.customerId } : {}) });
    } else {
      setBooking(blank(today, { jobId: j.id, name: j.customer, address: j.address, phone: j.phone, what: j.what ?? '', ...(j.customerId ? { customerId: j.customerId } : {}) }));
    }
    // Once, when the job is found; later changes to the schedule mustn't reopen the sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forJob, jobsLoaded, canMove]);

  return (
    <View style={styles.stack} testID="schedule">
      <MonthCalendar shown={shown} selected={day} today={today} counts={counts} onSelect={pickDay} onMonth={moveMonth} testID="schedule-calendar" />
      <Text style={styles.dayTitle} testID="schedule-day">
        {dayLabel(day, today)}: {list.filter((a) => a.status === 'booked').length} booked
      </Text>
      {list.length === 0 ? <Text style={styles.meta}>Nothing on this day.</Text> : null}
      {rows.map((r) =>
        r.kind === 'gap' ? (
          <Pressable key={`gap-${r.start}`} onPress={() => setBooking(blank(day, { start: r.start }))} accessibilityRole="button" accessibilityLabel={`Free ${formatTime(r.start)} to ${formatTime(r.end)}, book a visit`} testID={`schedule-gap-${r.start}`} style={({ pressed }) => [styles.gap, pressed && styles.pressed]}>
            <Text style={styles.gapText}>
              Free {formatTime(r.start)} – {formatTime(r.end)}
            </Text>
            <Text style={styles.gapBook}>+ Book</Text>
          </Pressable>
        ) : (
          <Visit key={r.a.id} a={r.a} now={now()} business={business} onStatus={(s) => { if (!canMove && s === 'cancelled') return; setStatus(r.a.id, s); }} canCancel={canMove} onReschedule={canMove ? () => reschedule(r.a) : undefined} clash={r.a.status === 'booked' && overlaps(appointments, r.a).length > 0} />
        ),
      )}
      <Dock>
        <Action label="Book a visit" primary onPress={() => setBooking(blank(day))} testID="schedule-book" />
      </Dock>

      <BookSheet
        value={booking}
        today={today}
        customers={customers}
        editing={!!editing}
        editingId={editing}
        onCancel={leave}
        onSave={(a) => {
          if (editing) {
            if (!canMove) return;
            update(editing, a);
          } else add(a);
          setDay(startOfDay(a.start));
          leave();
        }}
        appointments={appointments}
      />
    </View>
  );
}

function blank(day: number, who: Partial<NewAppointment> = {}): NewAppointment {
  return { start: slotsFor(day)[4], minutes: 60, name: '', address: '', phone: '', what: '', ...who };
}

function Visit({ a, now, business, onStatus, onReschedule, canCancel = true, clash }: { a: Appointment; now: number; business: Business; onStatus: (s: Appointment['status']) => void; onReschedule?: () => void; canCancel?: boolean; clash: boolean }) {
  const styles = useStyles();
  const [eta, setEta] = useState(false);
  const [more, setMore] = useState(false);
  const [sure, setSure] = useState(false);
  const maps = mapsLink(a.address);
  const tel = phoneLink(a.phone);
  const off = a.status !== 'booked';
  return (
    <View style={[styles.item, off && styles.itemOff, clash && styles.clash]} testID={`visit-${a.id}`}>
      <Text style={styles.time}>
        {windowLabel(a)} · {a.minutes} min{a.status === 'done' ? ' · DONE' : a.status === 'cancelled' ? ' · CANCELLED' : ''}
      </Text>
      <Text style={styles.name}>{a.name || 'Customer'}</Text>
      {a.what ? <Text style={styles.detail}>{a.what}</Text> : null}
      {a.address ? <Text style={styles.detail}>{a.address}</Text> : null}
      {clash ? <Text style={styles.warn}>Overlaps another visit</Text> : null}
      {!off ? (
        <>
          {textLink(a.phone, '') ? (
            eta ? (
              <EtaPicker
                testID={`visit-eta-${a.id}`}
                onPick={(m) => {
                  setEta(false);
                  Linking.openURL(textLink(a.phone, onMyWayText(a, business, m))!).catch(() => undefined);
                }}
              />
            ) : (
              <Action label="On my way" grow primary onPress={() => setEta(true)} testID={`visit-omw-${a.id}`} />
            )
          ) : null}
          <View style={styles.row}>
            {maps ? <IconAction icon="📍" label="Directions" onPress={() => Linking.openURL(maps).catch(() => undefined)} testID={`visit-maps-${a.id}`} /> : null}
            {tel ? <IconAction icon="📞" label="Call" onPress={() => Linking.openURL(tel).catch(() => undefined)} testID={`visit-call-${a.id}`} /> : null}
            {textLink(a.phone, '') ? <IconAction icon="💬" label="Remind" onPress={() => Linking.openURL(textLink(a.phone, reminderText(a, business, now))!).catch(() => undefined)} testID={`visit-remind-${a.id}`} /> : null}
            {a.customerId ? <IconAction icon="👤" label="History" onPress={() => router.push({ pathname: '/customer/[id]', params: { id: a.customerId! } })} testID={`visit-customer-${a.id}`} /> : null}
            <IconAction icon="⋯" label="More" on={more} onPress={() => { setMore(!more); setSure(false); }} testID={`visit-more-${a.id}`} />
          </View>
          {more ? (
            <View style={styles.menu} testID={`visit-menu-${a.id}`}>
              <MenuItem label="Mark done" onPress={() => { setMore(false); onStatus('done'); }} testID={`visit-done-${a.id}`} />
              {onReschedule ? <MenuItem label="Reschedule" onPress={() => { setMore(false); onReschedule(); }} testID={`visit-reschedule-${a.id}`} /> : null}
              {!canCancel ? null : sure ? (
                <View style={styles.sure}>
                  <Text style={styles.detail}>Cancel this visit?</Text>
                  <View style={styles.row}>
                    <Action label="Keep it" grow onPress={() => setSure(false)} testID={`visit-keep-${a.id}`} />
                    <Action label="Yes, cancel" grow onPress={() => { setMore(false); setSure(false); onStatus('cancelled'); }} testID={`visit-cancel-yes-${a.id}`} />
                  </View>
                </View>
              ) : (
                <MenuItem label="Cancel visit" danger onPress={() => setSure(true)} testID={`visit-cancel-${a.id}`} />
              )}
            </View>
          ) : null}
        </>
      ) : (
        <Action label="Book again" onPress={() => onStatus('booked')} testID={`visit-rebook-${a.id}`} />
      )}
    </View>
  );
}

function BookSheet({
  value,
  today,
  customers,
  appointments,
  onSave,
  onCancel,
  editing,
  editingId,
}: {
  editing?: boolean;
  /** The visit being moved, so it doesn't count as clashing with itself. */
  editingId?: string | null;
  value: NewAppointment | null;
  today: number;
  customers: ReturnType<typeof useCustomers>['customers'];
  appointments: Appointment[];
  onSave: (a: NewAppointment) => void;
  onCancel: () => void;
}) {
  const styles = useStyles();
  const withWindow = (v: NewAppointment | null) => (v ? { ...v, windowMinutes: v.windowMinutes ?? DEFAULT_WINDOW } : null);
  const [a, setA] = useState<NewAppointment | null>(withWindow(value));
  const templates = useFsmTemplates();
  const what = templates.length ? templates.map((t) => t.name) : WHAT_FALLBACK;
  useEffect(() => setA(withWindow(value)), [value]);
  // Dispatch picks who the visit goes to, the way Dispatch's Assign sheet does: each worker with their free time and job count that day.
  const { client } = useOdoo();
  const isTech = useTech();
  const dayStart = a ? startOfDay(a.start) : 0;
  const [crew, setCrew] = useState<OdooUser[]>([]);
  const [dayJobs, setDayJobs] = useState<OdooTask[]>([]);
  const canPick = !!client && client.session.kind === 'oca' && !isTech;
  useEffect(() => {
    if (!canPick || !client || !value) return;
    let live = true;
    client.techs().then((w) => live && setCrew(w)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [canPick, client, !!value]);
  useEffect(() => {
    if (!canPick || !client || !dayStart) return;
    let live = true;
    client.jobsBetween(dayStart, addDays(dayStart, 1)).then((j) => live && setDayJobs(j)).catch(() => live && setDayJobs([]));
    return () => {
      live = false;
    };
  }, [canPick, client, dayStart]);
  const crewLanes = useMemo(() => lanesOf(crew, dayJobs), [crew, dayJobs]);
  const crewBusy = (id: number) => busyAt(crewLanes, id, a?.start, a?.minutes ?? 60);
  const crewSuggested = suggestWorker(crew, crewLanes, crewBusy);
  const crewMe = client?.session.me ?? 0;
  const crewDefault = crew.some((w) => w.id === crewMe) ? crewMe : crewSuggested;
  // A new visit starts on me (a worker) or the best free worker; one being moved keeps whoever has it until another is picked.
  useEffect(() => {
    if (canPick && !editing && crewDefault && a && a.techId === undefined) setA((p) => (p && p.techId === undefined ? { ...p, techId: crewDefault } : p));
  }, [canPick, editing, crewDefault, a?.techId === undefined]);
  if (!a) return null;
  const set = (patch: Partial<NewAppointment>) => setA((p) => (p ? { ...p, ...patch } : p));
  const day = startOfDay(a.start);
  const minutesIntoDay = a.start - day;
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  const suggestions = a.customerId ? [] : suggestCustomers(customers, a.name);
  const clashes = overlaps(
    appointments.filter((x) => !(editing && ((x.jobId && x.jobId === a.jobId) || x.id === editingId))),
    { id: '', start: a.start, minutes: a.minutes },
  );
  const canSave = a.name.trim() !== '' || a.address.trim() !== '';
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onCancel}>
      <KeyboardBackdrop style={styles.backdrop}>
        <View style={styles.sheet} testID="book-sheet">
          <View style={styles.titleRow}>
            <Text style={styles.sheetTitle}>{editing ? 'Reschedule the visit' : 'Book a visit'}</Text>
            <Pressable onPress={onCancel} style={styles.cancel} accessibilityRole="button" testID="book-cancel">
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.fields}>
            <Field label="Customer" value={a.name} onChange={(name) => set({ name, customerId: undefined })} placeholder="Name" testID="book-name" />
            {suggestions.map((c) => (
              <Pressable
                key={c.id}
                onPress={() => set({ customerId: c.id, name: c.name, phone: c.phone || a.phone, address: a.address || c.address })}
                accessibilityRole="button"
                testID={`book-suggest-${c.id}`}
                style={({ pressed }) => [styles.suggestion, pressed && styles.pressed]}
              >
                <Text style={styles.detail}>{[c.name, c.phone, c.address].filter(Boolean).join(' · ')}</Text>
              </Pressable>
            ))}
            <Field label="Address" value={a.address} onChange={(address) => set({ address })} placeholder="Street and town" autofill testID="book-address" />
            <Field label="Phone" value={a.phone} onChange={(phone) => set({ phone })} placeholder="For texts on the day" phone testID="book-phone" />
            <SectionTitle>What for</SectionTitle>
            <ChipRow options={what.map((w) => ({ label: w, value: w }))} value={a.what} onChange={(what) => set({ what })} scroll testID="book-what" />
            <NearDays address={a.address} appointments={appointments} today={today} days={days} day={day} skipJob={editing ? a.jobId : undefined} onPick={(d) => set({ start: d + minutesIntoDay })} />
            <SectionTitle>Day</SectionTitle>
            <ChipRow options={days.map((d) => ({ label: dayLabel(d, today), value: d }))} value={day} onChange={(d) => set({ start: d + minutesIntoDay })} scroll testID="book-day" />
            <SectionTitle>Time</SectionTitle>
            <View style={styles.slots} testID="book-time">
              {slotsFor(day).map((s) => {
                const on = s === a.start;
                return (
                  <Pressable key={s} onPress={() => set({ start: s })} accessibilityRole="radio" accessibilityState={{ selected: on }} style={({ pressed }) => [styles.slot, on && styles.slotOn, pressed && !on && styles.pressed]}>
                    <Text style={[styles.slotText, on && styles.slotTextOn]}>{formatTime(s)}</Text>
                  </Pressable>
                );
              })}
            </View>
            {canPick && crew.length > 0 ? (
              <>
                <SectionTitle>Who goes</SectionTitle>
                <WorkerPicks techs={crew} me={crewMe} value={a.techId ?? -1} onChange={(techId) => set({ techId })} line={(id) => loadLine(crewLanes, id, crewBusy(id), id === crewSuggested && id !== a.techId)} suggested={crewSuggested} testID="book-who" />
              </>
            ) : null}
            <SectionTitle>Arrival window</SectionTitle>
            <ChipRow options={WINDOWS} value={a.windowMinutes ?? DEFAULT_WINDOW} onChange={(windowMinutes) => set({ windowMinutes })} scroll testID="book-window" />
            <SectionTitle>How long</SectionTitle>
            <ChipRow options={LENGTHS} value={a.minutes} onChange={(minutes) => set({ minutes })} testID="book-length" />
            {clashes.length > 0 ? (
              <Text style={styles.warn} testID="book-clash">
                Overlaps {clashes.map((c) => `${formatTime(c.start)} ${c.name}`).join(', ')}
              </Text>
            ) : null}
          </ScrollView>
          <Pressable
            onPress={() => canSave && onSave(a)}
            disabled={!canSave}
            accessibilityRole="button"
            testID="book-save"
            style={({ pressed }) => [styles.save, !canSave && styles.saveOff, pressed && styles.pressed]}
          >
            <Text style={styles.saveText}>
              {editing ? `Move to ${dayLabel(a.start, today)} ${formatTime(a.start)}` : `Book ${dayLabel(a.start, today)} ${windowLabel(a)}`}
            </Text>
          </Pressable>
        </View>
      </KeyboardBackdrop>
    </Modal>
  );
}

/** Days someone is already booked near the address being booked, so one trip covers more. Needs the address and visits to be found on the map. */
function NearDays({ address, appointments, today, days, day, skipJob, onPick }: { address: string; appointments: Appointment[]; today: number; days: number[]; day: number; skipJob?: string; onPick: (day: number) => void }) {
  const styles = useStyles();
  const typed = address.trim();
  const booked = useMemo(() => appointments.filter((x) => x.status === 'booked' && x.start >= today && !(skipJob && x.jobId === skipJob)), [appointments, today, skipJob]);
  const geoAddresses = useMemo(() => (typed.length >= 8 ? [typed, ...booked.map((x) => x.address)] : []), [typed, booked]);
  const { points } = useGeocode(geoAddresses);
  const dayKey = days.join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const near = useMemo(() => nearDays(booked, points, points[typed], days, undefined, typed), [booked, points, typed, dayKey]);
  if (near.length === 0) return null;
  return (
    <View style={styles.field} testID="book-near">
      <SectionTitle>Already nearby</SectionTitle>
      <ChipRow
        options={near.slice(0, 4).map((n) => ({ label: `${dayLabel(n.day, today)} · ${formatMiles(n.miles)} from ${n.name || 'a visit'}${n.count > 1 ? ` +${n.count - 1}` : ''}`, value: n.day }))}
        value={day}
        onChange={onPick}
        scroll
        testID="book-near-days"
      />
    </View>
  );
}

function Field({ label, value, onChange, placeholder, phone, autofill, testID }: { label: string; value: string; onChange: (v: string) => void; placeholder: string; phone?: boolean; autofill?: boolean; testID: string }) {
  const styles = useStyles();
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        keyboardType={phone ? 'phone-pad' : 'default'}
        accessibilityLabel={label}
        testID={testID}
        style={styles.input}
      />
      {autofill ? <AddressSuggestions typed={value} focused={focused} onPick={(a) => onChange(a.address)} testID={`${testID}-place`} /> : null}
    </View>
  );
}

/** A small icon button with a short label under it, for the row of quick actions on a visit. */
function IconAction({ icon, label, onPress, on, testID }: { icon: string; label: string; onPress: () => void; on?: boolean; testID?: string }) {
  const styles = useStyles();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={testID} style={({ pressed }) => [styles.icon, on && styles.iconOn, pressed && styles.pressed]}>
      <Text style={styles.iconGlyph}>{icon}</Text>
      <Text style={styles.iconLabel} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

function MenuItem({ label, onPress, danger, testID }: { label: string; onPress: () => void; danger?: boolean; testID?: string }) {
  const styles = useStyles();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" testID={testID} style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}>
      <Text style={[styles.menuText, danger && styles.menuDanger]}>{label}</Text>
    </Pressable>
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

const useStyles = makeStyles(() => ({
  stack: { gap: sp(12) },
  dayTitle: { fontSize: type.value, fontWeight: '800', color: colors.text },
  item: { padding: sp(14), gap: sp(6), borderRadius: radius.card, borderWidth: bw(1), borderColor: colors.line, backgroundColor: colors.card, ...shadow },
  itemOff: { backgroundColor: colors.card },
  gap: { minHeight: touch.min, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: sp(14), borderRadius: radius.card, borderWidth: bw(1.5), borderStyle: 'dashed', borderColor: colors.line },
  gapText: { fontSize: fs(15), fontWeight: '700', color: colors.muted },
  gapBook: { fontSize: fs(15), fontWeight: '800', color: colors.selected },
  clash: { borderWidth: bw(4), borderColor: colors.caution },
  time: { fontSize: type.body, fontWeight: '800', color: colors.text },
  name: { fontSize: type.value, fontWeight: '800', color: colors.text },
  detail: { fontSize: type.body, fontWeight: '700', color: colors.text },
  meta: { fontSize: fs(16), fontWeight: '600', color: colors.muted },
  warn: { fontSize: type.body, fontWeight: '800', color: colors.stop },
  row: { flexDirection: 'row', gap: sp(8) },
  icon: { flex: 1, minHeight: touch.min, alignItems: 'center', justifyContent: 'center', paddingVertical: sp(6), borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border },
  iconOn: { backgroundColor: colors.info },
  iconGlyph: { fontSize: fs(20) },
  iconLabel: { fontSize: fs(13), fontWeight: '700', color: colors.text },
  menu: { borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(12) },
  menuItem: { minHeight: touch.min, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: colors.line },
  menuText: { fontSize: type.body, fontWeight: '800', color: colors.text },
  menuDanger: { color: colors.stop },
  sure: { gap: sp(8), paddingVertical: sp(10) },
  grow: { flex: 1 },
  left: { alignItems: 'flex-start', paddingVertical: sp(8) },
  button: { minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: sp(12), backgroundColor: colors.card },
  primary: { backgroundColor: colors.selected },
  pressed: { backgroundColor: colors.info },
  buttonText: { fontSize: type.body, fontWeight: '800', color: colors.text, textAlign: 'center' },
  primaryText: { color: colors.onSelected },
  backdrop: { flex: 1, backgroundColor: colors.backdrop, justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: sp(16), gap: sp(10), maxHeight: '94%' },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(12) },
  sheetTitle: { flex: 1, fontSize: type.value, fontWeight: '800', color: colors.text },
  cancel: { minHeight: touch.min, paddingHorizontal: sp(12), justifyContent: 'center' },
  cancelText: { fontSize: type.body, fontWeight: '800', color: colors.text, textDecorationLine: 'underline' },
  fields: { gap: sp(10), paddingBottom: sp(4) },
  field: { gap: sp(4) },
  label: { fontSize: type.label, fontWeight: '800', color: colors.text },
  input: {
    minHeight: touch.min,
    borderRadius: rad(10),
    borderWidth: bw(1.5),
    borderColor: colors.border,
    paddingHorizontal: sp(14),
    fontSize: type.body,
    fontWeight: '700',
    color: colors.text,
    backgroundColor: colors.bg,
  },
  suggestion: { minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, justifyContent: 'center', paddingHorizontal: sp(12), backgroundColor: colors.card },
  slots: { flexDirection: 'row', flexWrap: 'wrap', gap: sp(6) },
  slot: { minHeight: touch.min, minWidth: 96, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: sp(8) },
  slotOn: { backgroundColor: colors.selected },
  slotText: { fontSize: fs(17), fontWeight: '800', color: colors.text },
  slotTextOn: { color: colors.onSelected },
  save: { minHeight: touch.bar, borderRadius: rad(12), alignItems: 'center', justifyContent: 'center', backgroundColor: colors.selected },
  saveOff: { backgroundColor: colors.muted },
  saveText: { fontSize: type.value, fontWeight: '800', color: colors.onSelected },
}));
