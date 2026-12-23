import { router } from 'expo-router';
import { ComponentType, Ref, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { Text } from '../components/AppText';
import RNWebView, { WebViewMessageEvent, WebViewProps } from 'react-native-webview';
import { Action } from '../components/Buttons';
import { DayStrip } from '../components/DayStrip';
import { formatMiles, googleNavLink, googleRouteLink, googleSearchLink, miles, Point, wazeNavLink } from '../lib/geocode';
import { balance, invoiceLabel, invoiceStatus } from '../lib/invoices';
import { phoneLink } from '../lib/jobs';
import { DAY_COLORS, MapData, mapHtml, MapPin, parseMapMessage, PinKind, setDataScript } from '../lib/mapHtml';
import { lateJobs } from '../lib/dispatchAlerts';
import { OdooError, OdooPlace, OdooTask } from '../lib/odoo';
import { companyAddress } from '../lib/odooSettings';
import { formatMoney } from '../lib/prices';
import { addDays, Appointment, dayLabel, formatTime, JobDoneInfo, onDay, startOfDay, visitDone } from '../lib/schedule';
import { useJobs } from '../lib/useJobs';
import { retryGeocode, useGeocode } from '../lib/useGeocode';
import { useInvoices } from '../lib/useInvoices';
import { useOdoo } from '../lib/useOdoo';
import { useVisits } from '../lib/useVisits';
import { useStartJob } from '../lib/useStartJob';
import { colors, radius, shadow, touch, type, bw, fs, rad, sz, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

/** The WebView's class typing doesn't fit React 19's JSX checks; this is the part the map uses. */
interface WebHandle {
  injectJavaScript: (js: string) => void;
}
const WebView = RNWebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebHandle> }>;

/** Customers further than this from every stop aren't "nearby". */
export const NEARBY_MILES = 10;

/** A place on the map: one of today's stops, or a nearby customer worth a knock. */
export interface Place {
  id: string;
  kind: PinKind;
  label: string;
  title: string;
  detail: string;
  address: string;
  phone: string;
  appointment?: Appointment;
  customerId?: string;
  /** What the pin says: the weekday, when the map shows the whole week. */
  pinLabel?: string;
  color?: string;
  /** On a day other than the one picked. */
  dim?: boolean;
}

/** Today's stops in time order, numbered, and which one is next. */
export function routeStops(appointments: Appointment[], now: number, onDate: number = now, jobs: readonly JobDoneInfo[] = []): Place[] {
  const day = onDay(appointments, onDate).filter((a) => a.status !== 'cancelled');
  const next = day.find((a) => a.status === 'booked' && !visitDone(a, jobs) && a.start + a.minutes * 60000 > now);
  return day.map((a, i) => ({
    id: `stop-${a.id}`,
    kind: visitDone(a, jobs) ? 'done' : a === next ? 'next' : 'stop',
    label: String(i + 1),
    title: `${i + 1} · ${a.name} · ${formatTime(a.start)}`,
    detail: [a.address, a.what].filter(Boolean).join(' · '),
    address: a.address,
    phone: a.phone,
    appointment: a,
    ...(a.customerId ? { customerId: a.customerId } : {}),
  }));
}

/**
 * The week on a map: every day's stops as pins that say their weekday, in
 * that day's colour (the picked day bold, joined in order), and,
 * with Show nearby, customers who owe money ($) or have an open quote (Q)
 * near the route. Tap a pin for Navigate (Google Maps or Waze) and the job.
 */
export function TodayMapScreen({ now = Date.now, full = false }: { now?: () => number; full?: boolean }) {
  const styles = useStyles()
  const dotStyle = useDotStyle();
  const appointments = useVisits();
  const { jobs } = useJobs();
  const { invoices } = useInvoices();
  const { client } = useOdoo();
  const startJob = useStartJob();
  const t = now();
  const [nearby, setNearby] = useState(false);
  const [odooPlaces, setOdooPlaces] = useState<OdooPlace[]>([]);
  const [odooError, setOdooError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  // Jobs that need the dispatcher (Not assigned, Late), as red pins; the business address is where the map looks when nothing is booked.
  const [needs, setNeeds] = useState(false);
  const [needJobs, setNeedJobs] = useState<{ job: OdooTask; late: boolean }[]>([]);
  const [home, setHome] = useState('');

  // The week strip under the map picks the day shown: today first, then six more.
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(startOfDay(t), i)), [t]);
  const [picked, setPicked] = useState(days[0]);
  const counts = days.map((d) => onDay(appointments, d).filter((a) => a.status !== 'cancelled').length);
  const stops = useMemo(() => routeStops(appointments, t, picked, jobs), [appointments, t, picked, jobs]);
  // The whole week on the map: every day's stops, each pin saying its weekday in that day's colour.
  const weekStops = useMemo(
    () =>
      days.flatMap((d, i) =>
        routeStops(appointments, t, d, jobs).map<Place>((p) => ({
          ...p,
          pinLabel: new Date(d).toLocaleDateString('en-US', { weekday: 'short' }),
          color: DAY_COLORS[i % DAY_COLORS.length],
          dim: d !== picked,
        })),
      ),
    [appointments, t, days, picked],
  );
  const stopDay = (id: string) => days.find((d) => routeStops(appointments, t, d, jobs).some((s) => s.id === id));

  useEffect(() => {
    if (!nearby || !client) {
      setOdooPlaces([]);
      return;
    }
    let alive = true;
    setOdooError(null);
    // Each layer on its own: a tech who can't read invoices still sees quotes, and the other way round.
    Promise.allSettled([client.owedInvoices(), client.openQuotes()]).then((res) => {
      if (!alive) return;
      setOdooPlaces(res.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])));
      const failed = res.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (failed.length === res.length) setOdooError(failed[0].reason instanceof OdooError ? failed[0].reason.message : "Couldn't read Odoo.");
    });
    return () => {
      alive = false;
    };
  }, [nearby, client]);

  useEffect(() => {
    if (!client) return;
    let alive = true;
    companyAddress(client).then((a) => alive && setHome(a)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client]);

  useEffect(() => {
    if (!needs || !client) {
      setNeedJobs([]);
      return;
    }
    let alive = true;
    const day = startOfDay(Date.now());
    Promise.allSettled([client.unassignedTasks(), client.jobsBetween(day, addDays(day, 1))]).then(([open, today]) => {
      if (!alive) return;
      const un = open.status === 'fulfilled' ? open.value : [];
      const late = today.status === 'fulfilled' ? lateJobs(today.value, Date.now()) : [];
      setNeedJobs([...late.map((job) => ({ job, late: true })), ...un.map((job) => ({ job, late: false }))]);
      if (open.status === 'rejected' && today.status === 'rejected') setOdooError(open.reason instanceof OdooError ? open.reason.message : "Couldn't read Odoo.");
    });
    return () => {
      alive = false;
    };
  }, [needs, client]);

  const needPlaces = useMemo<Place[]>(
    () =>
      needJobs
        .filter(({ job }) => job.address.trim())
        .map<Place>(({ job, late }) => ({
          id: `need-${late ? 'late' : 'unassigned'}-${job.id}`,
          kind: late ? 'late' : 'unassigned',
          label: late ? '!' : '?',
          title: `${late ? 'Late' : 'Not assigned'} · ${job.customer || job.name}`,
          detail: [job.address, job.name].filter(Boolean).join(' · '),
          address: job.address,
          phone: job.phone,
        })),
    [needJobs],
  );
  const needNoAddress = needJobs.length - needPlaces.length;

  /** Owed on the phone's invoices, plus Odoo's invoices and quotes the phone doesn't have. */
  const extras = useMemo<(Place & { at?: Point })[]>(() => {
    if (!nearby) return [];
    const owed = invoices.filter((i) => i.address.trim() && ['unpaid', 'partial'].includes(invoiceStatus(i)));
    const sentIds = new Set(invoices.map((i) => i.odoo?.id).filter(Boolean));
    const fromPhone = owed.map<Place>((i) => ({
      id: `owed-${i.id}`,
      kind: 'owed',
      label: '$',
      title: `${i.billTo || 'Customer'} owes ${formatMoney(balance(i))}`,
      detail: `${invoiceLabel(i)} · ${i.address}`,
      address: i.address,
      phone: '',
      ...(i.customerId ? { customerId: i.customerId } : {}),
    }));
    const fromOdoo = odooPlaces
      .filter((p) => p.address.trim() && !(p.kind === 'owed' && sentIds.has(p.id)))
      .map<Place & { at?: Point }>((p) => ({
        id: `odoo-${p.kind}-${p.id}`,
        kind: p.kind,
        label: p.kind === 'owed' ? '$' : 'Q',
        title: p.kind === 'owed' ? `${p.customer} owes ${formatMoney(p.cents)}` : `${p.customer} · quote ${formatMoney(p.cents)}`,
        detail: `${p.ref} · ${p.address}`,
        address: p.address,
        phone: p.phone,
        ...(p.lat !== undefined && p.lon !== undefined ? { at: { lat: p.lat, lon: p.lon } } : {}),
      }));
    return [...fromPhone, ...fromOdoo].slice(0, 60);
  }, [nearby, invoices, odooPlaces]);

  const addresses = useMemo(() => [...weekStops.map((s) => s.address), ...extras.filter((e) => !e.at).map((e) => e.address), ...needPlaces.map((n) => n.address), ...(home ? [home] : [])], [weekStops, extras, needPlaces, home]);
  const { points, waiting } = useGeocode(addresses);
  const pointOf = useCallback((p: Place & { at?: Point }) => p.at ?? points[p.address.trim()] ?? undefined, [points]);

  const stopPoints = stops.map((s) => pointOf(s)).filter((p): p is Point => !!p);
  const shownExtras = extras.filter((e) => {
    const p = pointOf(e);
    if (!p) return false;
    return stopPoints.length === 0 || stopPoints.some((s) => miles(s, p) <= NEARBY_MILES);
  });
  const shownNeeds = needPlaces.filter((n) => pointOf(n));
  const listed: Place[] = [...stops, ...shownNeeds, ...shownExtras];
  const all: Place[] = [...weekStops, ...shownNeeds, ...shownExtras];
  // Addresses the map couldn't place exactly: not found at all, or only by ZIP.
  const problems = [...stops, ...extras.filter((e) => !e.at)].flatMap((p) => {
    const v = p.address.trim() ? points[p.address.trim()] : undefined;
    return v === null ? [{ p, missing: true }] : v?.approx ? [{ p, missing: false }] : [];
  });
  const notFound = new Set(problems.filter((x) => x.missing).map((x) => x.p.address.trim())).size;
  const approx = new Set(problems.filter((x) => !x.missing).map((x) => x.p.address.trim())).size;
  const [showProblems, setShowProblems] = useState(false);
  const noAddress = stops.filter((s) => !s.address.trim()).length;

  // The page gets new pins without reloading; it re-fits only when the set of pins changes.
  const web = useRef<WebHandle>(null);
  const [ready, setReady] = useState(false);
  const pins: MapPin[] = all.flatMap((p) => {
    const at = pointOf(p);
    return at
      ? [{ id: p.id, lat: at.lat, lon: at.lon, label: p.pinLabel ?? p.label, kind: p.kind, ...(p.color ? { color: p.color } : {}), ...(p.dim ? { dim: true } : {}), ...(at.approx ? { approx: true } : {}) }]
      : [];
  });
  const homeAt = home ? points[home.trim()] : undefined;
  // With no pins the map looks at the business, not the whole country.
  const pinKey = pins.length ? pins.map((p) => p.id).join(',') : homeAt ? 'home' : '';
  const lastFit = useRef('');
  const data: MapData = { pins, ...(homeAt ? { home: [homeAt.lat, homeAt.lon] as [number, number] } : {}), route: stops.map((s) => pointOf(s)).filter((p): p is Point => !!p).map((p) => [p.lat, p.lon]), fit: pinKey !== lastFit.current, ...(selected ? { selected } : {}) };
  const script = setDataScript(data);
  useEffect(() => {
    if (!ready) return;
    web.current?.injectJavaScript(script);
    lastFit.current = pinKey;
  }, [ready, script, pinKey]);

  const onMessage = (e: WebViewMessageEvent) => {
    const m = parseMapMessage(e.nativeEvent.data);
    if (!m) return;
    if (m.type === 'ready') {
      lastFit.current = '';
      setReady(true);
    } else if (m.type === 'offline') setOffline(true);
    else {
      setSelected(m.id);
      // A pin from another day switches the strip and the list to that day.
      const day = stopDay(m.id);
      if (day !== undefined) setPicked(day);
    }
  };

  const sel = all.find((p) => p.id === selected) ?? null;
  const prev = sel?.appointment ? stops[stops.findIndex((s) => s.id === sel.id) - 1] : undefined;
  const fromPrev = sel && prev && pointOf(sel) && pointOf(prev) ? miles(pointOf(prev)!, pointOf(sel)!) : undefined;
  const html = useMemo(() => mapHtml(colors.selected), []);
  const route = googleRouteLink(stops.filter((s) => s.kind !== 'done').map((s) => s.address));
  const open = (url: string | undefined) => url && Linking.openURL(url).catch(() => undefined);

  const driveMiles = stops.reduce((n, s, i) => {
    const a = i > 0 ? pointOf(stops[i - 1]) : undefined;
    const b = pointOf(s);
    return a && b ? n + miles(a, b) : n;
  }, 0);
  const unpaidCount = invoices.filter((i) => !i.voidedAt && ['unpaid', 'partial'].includes(invoiceStatus(i))).length;
  const [sheetOpen, setSheetOpen] = useState(false);

  return (
    <View style={full ? styles.full : styles.stack} testID="today-map">
      <View style={full ? styles.mapFull : styles.mapBox}>
        <WebView
          ref={web}
          source={{ html, baseUrl: 'https://johnsons.hivemindjohnson.work/' }}
          originWhitelist={['*']}
          onMessage={onMessage}
          javaScriptEnabled
          setSupportMultipleWindows={false}
          nestedScrollEnabled
          style={styles.map}
          testID="map-webview"
        />
        <Pressable
          onPress={() => setNearby((n) => !n)}
          accessibilityRole="switch"
          accessibilityState={{ checked: nearby }}
          testID="map-nearby"
          style={({ pressed }) => [styles.nearby, nearby && styles.nearbyOn, pressed && styles.pressed]}
        >
          <Text style={[styles.nearbyText, nearby && styles.nearbyTextOn]}>{nearby ? 'Nearby: on' : 'Show nearby'}</Text>
        </Pressable>
        {client ? (
          <Pressable
            onPress={() => setNeeds((n) => !n)}
            accessibilityRole="switch"
            accessibilityState={{ checked: needs }}
            testID="map-needs"
            style={({ pressed }) => [styles.nearby, styles.needs, needs && styles.nearbyOn, pressed && styles.pressed]}
          >
            <Text style={[styles.nearbyText, needs && styles.nearbyTextOn]}>{needs ? 'Needs you: on' : 'Show needs you'}</Text>
          </Pressable>
        ) : null}
      </View>

      {full ? (
        <View style={styles.sheet} testID="map-sheet">
          <Pressable onPress={() => setSheetOpen((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: sheetOpen }} accessibilityLabel="Stops, drive and unpaid. Tap to show the list" testID="map-sheet-toggle" style={styles.sheetTop}>
            <View style={styles.handle} />
            <View style={styles.stats}>
              <View style={styles.stat}><Text style={styles.statLabel}>Stops</Text><Text style={styles.statValue} testID="map-stat-stops">{stops.length}</Text></View>
              <View style={styles.stat}><Text style={styles.statLabel}>Drive</Text><Text style={styles.statValue} testID="map-stat-drive">{driveMiles > 0 ? formatMiles(driveMiles) : '–'}</Text></View>
              <View style={styles.stat}><Text style={styles.statLabel}>Unpaid</Text><Text style={[styles.statValue, unpaidCount > 0 && styles.statWarn]} testID="map-stat-unpaid">{unpaidCount}</Text></View>
            </View>
          </Pressable>
          <DayStrip days={days} counts={counts} selected={picked} onSelect={(d) => { setPicked(d); setSelected(null); }} testID="map-days" compact />
          {stops.length === 0 && !sel ? (
            <Text style={styles.note} testID="map-empty">
              {needs
                ? needJobs.length === 0
                  ? `Nothing booked ${dayLabel(picked, t).toLowerCase()}, and no jobs are late or waiting for a tech.`
                  : `Nothing booked ${dayLabel(picked, t).toLowerCase()}. Red pins are jobs that need you.`
                : `Nothing booked ${dayLabel(picked, t).toLowerCase()}. Tap Show needs you to see jobs with no tech or running late.`}
            </Text>
          ) : null}
          {sel ? (
            <View style={styles.selRow} testID="map-selected">
              <View style={styles.grow}>
                <Text style={styles.lineTitle} numberOfLines={1}>{sel.title}</Text>
                {sel.detail ? <Text style={styles.lineSub} numberOfLines={1}>{sel.detail}</Text> : null}
              </View>
              <Action label="Go" primary onPress={() => open(googleNavLink(sel.address, pointOf(sel)))} testID="map-nav-google" />
              {sel.appointment ? <Action label={sel.appointment.jobId ? 'Open job' : 'Start job'} onPress={() => startJob(sel.appointment!)} testID="map-open-job" /> : null}
            </View>
          ) : null}
          {sheetOpen ? (
            <View style={styles.sheetList}>
              {listed.map((p) => (
                <Pressable key={p.id} onPress={() => setSelected(p.id)} accessibilityRole="button" accessibilityState={{ selected: p.id === selected }} testID={`map-row-${p.id}`} style={({ pressed }) => [styles.lineTight, p.id === selected && styles.lineOn, pressed && styles.pressed]}>
                  <Text style={styles.lineTitle} numberOfLines={1}>{p.title}</Text>
                  {p.detail ? <Text style={styles.lineSub} numberOfLines={1}>{p.detail}</Text> : null}
                </Pressable>
              ))}
              {route ? <Action label="Whole day in Google Maps" onPress={() => open(route)} testID="map-route" /> : null}
            </View>
          ) : null}
          <Text style={styles.meta} testID="map-status">
            {offline ? 'No map without internet. ' : ''}
            {waiting > 0 ? `Finding ${waiting} address${waiting === 1 ? '' : 'es'} on the map... ` : ''}
            {problems.length > 0 ? `${notFound + approx} address${notFound + approx === 1 ? '' : 'es'} not placed exactly. ` : ''}
            {needs && needJobs.length ? `${needJobs.length} job${needJobs.length === 1 ? '' : 's'} need you: ! late, ? not assigned.${needNoAddress > 0 ? ` ${needNoAddress} ha${needNoAddress === 1 ? 's' : 've'} no address.` : ''} ` : ''}
            {nearby && shownExtras.length ? `${shownExtras.length} nearby: $ owes money, Q open quote.` : ''}
            {odooError ? odooError : ''}
          </Text>
        </View>
      ) : (
        <>
      <DayStrip days={days} counts={counts} selected={picked} onSelect={(d) => { setPicked(d); setSelected(null); }} testID="map-days" />
      <Text style={styles.dayTitle} testID="map-day">
        {dayLabel(picked, t)} · {stops.length === 0 ? 'nothing booked' : `${stops.length} visit${stops.length === 1 ? '' : 's'}`}
      </Text>

      <Text style={styles.meta} testID="map-status">
        {offline ? 'No map without internet. ' : ''}
        {waiting > 0 ? `Finding ${waiting} address${waiting === 1 ? '' : 'es'} on the map... ` : ''}
        {noAddress > 0 ? `${noAddress} stop${noAddress === 1 ? ' has' : 's have'} no address. ` : ''}
        {nearby ? (shownExtras.length ? `${shownExtras.length} nearby: $ owes money, Q open quote.` : waiting ? '' : `Nobody who owes or has an open quote within ${NEARBY_MILES} mi.`) : ''}
        {odooError ? ` ${odooError}` : ''}
      </Text>

      {problems.length > 0 ? (
        <Pressable
          onPress={() => setShowProblems((v) => !v)}
          accessibilityRole="button"
          accessibilityState={{ expanded: showProblems }}
          testID="map-problems-toggle"
          style={({ pressed }) => [styles.problemBar, pressed && styles.pressed]}
        >
          <Text style={[styles.problemText, styles.grow]}>
            {[notFound ? `${notFound} address${notFound === 1 ? '' : 'es'} not found` : '', approx ? `${approx} placed by ZIP only` : ''].filter(Boolean).join(' · ')}
          </Text>
          <Text style={styles.problemText}>{showProblems ? 'Hide' : 'See which'}</Text>
        </Pressable>
      ) : null}
      {showProblems && problems.length > 0 ? (
        <View style={styles.problems} testID="map-problems">
          <Text style={styles.note}>
            Usually the city doesn't match the ZIP, or the street is new or misspelled. Check it in Google Maps, fix it where it was typed (Odoo jobs on the contact in Odoo, other visits in the schedule), then tap Try again.
          </Text>
          {problems.map(({ p, missing }) => (
            <View key={p.id} style={styles.problem} testID={`map-problem-${p.id}`}>
              <Text style={styles.lineTitle}>{p.title}</Text>
              <Text style={styles.lineSub}>
                {p.address} · {missing ? 'not found' : 'pin is at the middle of the ZIP, not the house'}
              </Text>
              <View style={styles.row}>
                <Action label="Try again" grow onPress={() => retryGeocode(p.address)} testID={`map-retry-${p.id}`} />
                <Action label="Google Maps" grow onPress={() => open(googleSearchLink(p.address))} testID={`map-search-${p.id}`} />
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {sel ? (
        <View style={styles.card} testID="map-selected">
          <View style={styles.cardHead}>
            <Text style={[styles.cardTitle, styles.grow]}>{sel.title}</Text>
            {fromPrev !== undefined ? <Text style={styles.meta}>{formatMiles(fromPrev)} from {prev!.label}</Text> : null}
          </View>
          {sel.detail ? <Text style={styles.cardSub}>{sel.detail}</Text> : null}
          <View style={styles.row}>
            <Action label="Google Maps" grow onPress={() => open(googleNavLink(sel.address, pointOf(sel)))} testID="map-nav-google" />
            <Action label="Waze" grow onPress={() => open(wazeNavLink(sel.address, pointOf(sel)))} testID="map-nav-waze" />
          </View>
          {sel.appointment ? (
            <Action label={sel.appointment.jobId ? 'Open job' : 'Start job'} primary onPress={() => startJob(sel.appointment!)} testID="map-open-job" />
          ) : (
            <View style={styles.row}>
              {phoneLink(sel.phone) ? <Action label="Call" grow onPress={() => open(phoneLink(sel.phone))} testID="map-call" /> : null}
              {sel.customerId ? <Action label="Customer" grow onPress={() => router.push({ pathname: '/customer/[id]', params: { id: sel.customerId! } })} testID="map-customer" /> : null}
            </View>
          )}
        </View>
      ) : null}

      {route ? <Action label="Whole day in Google Maps" onPress={() => open(route)} testID="map-route" /> : null}

      {stops.length === 0 ? <Text style={styles.note}>Nothing booked this day. Turn on Show nearby to see who owes money or has an open quote.</Text> : null}
      <View>
        {listed.map((p) => (
          <Pressable key={p.id} onPress={() => setSelected(p.id)} accessibilityRole="button" accessibilityState={{ selected: p.id === selected }} testID={`map-row-${p.id}`} style={({ pressed }) => [styles.line, p.id === selected && styles.lineOn, pressed && styles.pressed]}>
            <View style={[styles.dot, dotStyle[p.kind], p.color && p.kind !== 'done' ? { backgroundColor: p.color, borderColor: p.color } : null]}>
              <Text style={[styles.dotText, (p.kind === 'next' || p.kind === 'stop' || p.kind === 'late') && styles.dotTextLight]}>{p.label}</Text>
            </View>
            <View style={styles.grow}>
              <Text style={styles.lineTitle}>{p.title}</Text>
              {p.detail ? <Text style={styles.lineSub}>{p.detail}</Text> : null}
            </View>
          </Pressable>
        ))}
      </View>
      <Text style={styles.credit}>Map © OpenStreetMap contributors. Addresses are looked up with OpenStreetMap Nominatim and kept on this phone.</Text>
        </>
      )}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(12) },
  full: { flex: 1, minHeight: 560 },
  mapFull: { flex: 1, minHeight: 300, overflow: 'hidden', backgroundColor: '#E9EDE6' },
  sheet: { backgroundColor: colors.bg, borderTopWidth: bw(1), borderTopColor: colors.line, paddingHorizontal: sp(12), paddingBottom: sp(8), gap: sp(8) },
  sheetTop: { gap: sp(6), paddingTop: sp(6) },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: colors.border },
  stats: { flexDirection: 'row' },
  stat: { flex: 1 },
  statLabel: { fontSize: fs(13), fontWeight: '700', color: colors.muted },
  statValue: { fontSize: fs(22), fontWeight: '800', color: colors.text },
  statWarn: { color: colors.warn },
  selRow: { flexDirection: 'row', alignItems: 'center', gap: sp(8) },
  sheetList: { gap: sp(4) },
  lineTight: { paddingVertical: sp(6), paddingHorizontal: sp(10), borderRadius: rad(8), borderWidth: bw(1), borderColor: colors.line, backgroundColor: colors.card },
  row: { flexDirection: 'row', gap: sp(8) },
  grow: { flex: 1 },
  mapBox: { height: 340, borderRadius: radius.sheet, borderWidth: bw(1), borderColor: colors.line, overflow: 'hidden', backgroundColor: '#E9EDE6' },
  map: { flex: 1, backgroundColor: '#E9EDE6' },
  nearby: { position: 'absolute', right: 10, top: 10, minHeight: sz(48), paddingHorizontal: sp(14), borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.border, backgroundColor: colors.card, justifyContent: 'center' },
  nearbyOn: { backgroundColor: colors.selected, borderColor: colors.selected },
  needs: { top: 70 },
  nearbyText: { fontSize: fs(16), fontWeight: '800', color: colors.text },
  nearbyTextOn: { color: colors.onSelected },
  dayTitle: { fontSize: fs(18), fontWeight: '800', color: colors.text },
  meta: { fontSize: fs(15), fontWeight: '700', color: colors.muted },
  note: { fontSize: fs(16), color: colors.muted, lineHeight: fs(22) },
  card: { backgroundColor: colors.card, borderWidth: bw(1), borderColor: colors.line, borderRadius: radius.card, padding: sp(14), gap: sp(10), ...shadow },
  cardHead: { flexDirection: 'row', alignItems: 'baseline', gap: sp(8) },
  cardTitle: { fontSize: fs(20), fontWeight: '800', color: colors.text },
  cardSub: { fontSize: fs(16), fontWeight: '700', color: colors.muted },
  line: { minHeight: touch.min + 8, flexDirection: 'row', alignItems: 'center', gap: sp(12), backgroundColor: colors.card, borderRadius: radius.card, borderWidth: bw(1), borderColor: colors.line, paddingVertical: sp(8), paddingHorizontal: sp(12), marginBottom: sp(8), ...shadow },
  lineOn: { borderColor: colors.selected, borderWidth: bw(1.5) },
  lineTitle: { fontSize: type.body, fontWeight: '800', color: colors.text },
  lineSub: { fontSize: fs(15), fontWeight: '600', color: colors.muted },
  dot: { width: 40, height: 40, borderRadius: rad(20), alignItems: 'center', justifyContent: 'center', borderWidth: bw(1.5), borderColor: colors.border },
  dotText: { fontSize: fs(16), fontWeight: '800', color: colors.text },
  dotTextLight: { color: colors.onSelected },
  pressed: { backgroundColor: colors.info },
  problemBar: { minHeight: touch.min, flexDirection: 'row', alignItems: 'center', gap: sp(8), paddingHorizontal: sp(12), borderRadius: rad(12), backgroundColor: colors.warnBg },
  problemText: { fontSize: fs(16), fontWeight: '800', color: colors.text },
  problems: { gap: sp(10) },
  problem: { gap: sp(6), padding: sp(12), borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.border },
  credit: { fontSize: fs(13), fontWeight: '600', color: colors.muted },
}));

const useDotStyle = makeStyles(() => ({
  next: { backgroundColor: colors.selected, borderColor: colors.selected },
  stop: { backgroundColor: colors.text },
  done: { backgroundColor: colors.info },
  owed: { backgroundColor: colors.warnBg },
  quote: { backgroundColor: colors.card },
  unassigned: { backgroundColor: colors.card, borderColor: colors.stop },
  late: { backgroundColor: colors.stop, borderColor: colors.stop },
}));