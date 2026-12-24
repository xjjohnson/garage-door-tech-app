/**
 * What Odoo has on file for the house and the customer: a repeat-customer
 * badge ("12 visits · $4,800 spent"), and a House card on the job with the
 * doors and openers (with warranty dates) and the visits made there before.
 * Everything is read from Odoo; the last read is kept so it still shows with
 * no signal. Read-only.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Icon } from './Icon';
import { Text } from './AppText';
import { formatJobDate } from '../lib/jobs';
import { log } from '../lib/log';
import { badgeText, CustomerBadge, fetchCustomerBadge, fetchCustomerEquipment, HouseEquipment, fetchHouseHistory, houseForJob, HouseHistory as House, isRepeat, warrantyStatus } from '../lib/odooHouse';
import { formatMoney } from '../lib/prices';
import { Invoice, invoiceNo } from '../lib/invoices';
import { useInvoices } from '../lib/useInvoices';
import { useJobs } from '../lib/useJobs';
import { useOdoo } from '../lib/useOdoo';
import { colors, radius, touch, type, bw, fs, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

export const HOUSE_STORAGE_KEY = 'odoo-house/v2';
export const BADGE_STORAGE_KEY = 'odoo-badge/v1';

async function readSaved<T>(key: string, id: string): Promise<T | undefined> {
  try {
    const all = JSON.parse((await AsyncStorage.getItem(key)) ?? '{}') as Record<string, T>;
    return all && typeof all === 'object' ? all[id] : undefined;
  } catch {
    return undefined;
  }
}
async function writeSaved<T>(key: string, id: string, value: T): Promise<void> {
  try {
    const all = JSON.parse((await AsyncStorage.getItem(key)) ?? '{}') as Record<string, T>;
    await AsyncStorage.setItem(key, JSON.stringify({ ...(all && typeof all === 'object' ? all : {}), [id]: value }));
  } catch {
    // Not saved; the next read just asks Odoo again.
  }
}

/** A customer's visits and spend from Odoo, null until read (or with no Odoo). */
export function useCustomerBadge(partnerId: number | undefined): CustomerBadge | null {
  const { client } = useOdoo();
  const [badge, setBadge] = useState<CustomerBadge | null>(null);
  useEffect(() => {
    if (!partnerId) return;
    let live = true;
    readSaved<CustomerBadge>(BADGE_STORAGE_KEY, String(partnerId)).then((s) => live && s && setBadge((b) => b ?? s));
    if (client) {
      fetchCustomerBadge(client, partnerId)
        .then((b) => {
          if (!live) return;
          setBadge(b);
          writeSaved(BADGE_STORAGE_KEY, String(partnerId), b);
        })
        .catch((e) => log.warn('odoo', `customer badge: ${e instanceof Error ? e.message : String(e)}`));
    }
    return () => {
      live = false;
    };
  }, [client, partnerId]);
  return badge;
}

/** The badge as a pill; nothing for a customer with no history. */
export function CustomerBadgeLine({ partnerId, testID = 'customer-badge', onDark }: { partnerId: number | undefined; testID?: string; onDark?: boolean }) {
  const styles = useStyles();
  const badge = useCustomerBadge(partnerId);
  const text = badge ? badgeText(badge, formatMoney) : null;
  if (!badge || !text) return null;
  return (
    <View style={styles.badgeRow} testID={testID}>
      {isRepeat(badge) ? <Text style={[styles.repeat, onDark && styles.repeatDark]}>REPEAT CUSTOMER</Text> : null}
      <Text style={[styles.badge, onDark && styles.badgeDark]}>{text}</Text>
    </View>
  );
}

/** The house's doors, openers and past visits from Odoo; `orderId` is the Odoo job being opened. */
export function useHouseHistory(orderId: number | undefined, where?: { partnerId?: number; address?: string }): { house: House | null; error: string | null } {
  const { client } = useOdoo();
  const [house, setHouse] = useState<House | null>(null);
  const [error, setError] = useState<string | null>(null);
  const partnerId = where?.partnerId;
  const address = where?.address?.trim();
  const savedKey = `o${orderId}${address ? `@${address.toLowerCase()}` : ''}`;
  useEffect(() => {
    if (!orderId) return;
    let live = true;
    setHouse(null);
    readSaved<House>(HOUSE_STORAGE_KEY, savedKey).then((s) => live && s && setHouse((h) => h ?? s));
    if (client) {
      (async () => {
        // Only this job's own house: no match shows nothing, never the customer's other houses.
        const loc = await houseForJob(client, partnerId, address, orderId);
        if (!loc) {
          if (!live) return;
          setHouse(address ? { locationId: 0, equipment: [], visits: [], at: Date.now() } : null);
          return;
        }
        const h = await fetchHouseHistory(client, loc, orderId);
        if (!live) return;
        setHouse(h);
        setError(null);
        writeSaved(HOUSE_STORAGE_KEY, savedKey, h);
      })().catch((e) => {
        if (!live) return;
        setError(e instanceof Error ? e.message : String(e));
        log.warn('odoo', `house history: ${e instanceof Error ? e.message : String(e)}`);
      });
    }
    return () => {
      live = false;
    };
  }, [client, orderId, partnerId, address]);
  return { house, error };
}

/** The House card on a job: doors and openers with warranty, and the visits here before. */
export function HouseCard({ orderId, partnerId, address, now = Date.now }: { orderId: number | undefined; partnerId?: number; address?: string; now?: () => number }) {
  const styles = useStyles();
  const { house, error } = useHouseHistory(orderId, { partnerId, address });
  const [open, setOpen] = useState(false);
  const { invoices } = useInvoices();
  const { jobs } = useJobs();
  if (!orderId) return null;
  if (!house) return error ? <Text style={styles.meta}>Couldn&apos;t read this house from Odoo: {error}</Text> : null;
  const t = now();
  return (
    <View style={styles.card} testID="house-card">
      <Pressable onPress={() => setOpen((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: open }} testID="house-card-open" style={styles.top}>
        <View style={styles.grow}>
          <Text style={styles.name}>This house</Text>
          <Text style={styles.meta}>{houseLine(house, t)}</Text>
        </View>
        <Text style={styles.chevron}>{open ? '–' : '+'}</Text>
      </Pressable>
      {!open ? null : <>
      {house.lastVisit ? <Text style={styles.body}>Last visit {formatJobDate(house.lastVisit)}</Text> : null}
      <Text style={styles.sub}>Doors and openers</Text>
      {house.equipment.length === 0 ? <Text style={styles.meta}>None on file in Odoo for this house.</Text> : null}
      {house.equipment.map((e) => {
        const w = warrantyStatus(e, t);
        return (
          <View key={e.id} style={styles.item} testID={`house-equipment-${e.id}`}>
            <Text style={styles.body}>{e.name}</Text>
            {w ? <Text style={[styles.meta, w.active ? styles.ok : styles.ended]}>{w.text}</Text> : null}
            {e.lines.filter((l) => !/^Warranty on /.test(l)).map((l, i) => {
              const inv = soldInvoice(l, invoices);
              return inv ? (
                <Pressable key={i} onPress={() => openSold(inv, jobs)} accessibilityRole="link" testID={`house-sold-${e.id}`} style={styles.link}>
                  <Text style={[styles.meta, styles.linkText]}>{l} ›</Text>
                </Pressable>
              ) : (
                <Text key={i} style={styles.meta}>
                  {l}
                </Text>
              );
            })}
          </View>
        );
      })}
      <Text style={styles.sub}>Past visits</Text>
      {house.visits.length === 0 ? <Text style={styles.meta}>No other visits at this house.</Text> : null}
      {house.visits.map((v) => (
        <View key={v.id} style={styles.item} testID={`house-visit-${v.id}`}>
          <Text style={styles.body}>
            {v.name}
            {v.what ? ` · ${v.what}` : ''}
          </Text>
          <Text style={styles.meta}>{[v.when !== undefined ? formatJobDate(v.when) : '', v.stage].filter(Boolean).join(' · ')}</Text>
        </View>
      ))}
      </>}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: sp(8) },
  repeatDark: { backgroundColor: colors.warnBg, color: colors.warn },
  badgeDark: { color: colors.onHead },
  repeat: { fontSize: fs(13), fontWeight: '800', color: colors.onSelected, backgroundColor: colors.selected, borderRadius: 999, paddingHorizontal: sp(10), paddingVertical: sp(3), overflow: 'hidden' },
  badge: { fontSize: fs(16), fontWeight: '800', color: colors.text },
  card: { backgroundColor: colors.card, borderRadius: radius.card, borderWidth: bw(1), borderColor: colors.line, paddingHorizontal: sp(14), paddingVertical: sp(10), gap: sp(6) },
  top: { flexDirection: 'row', alignItems: 'center', gap: sp(8), minHeight: touch.min },
  grow: { flex: 1, gap: sp(2) },
  name: { fontSize: type.body, fontWeight: '800', color: colors.text },
  chevron: { fontSize: type.big, fontWeight: '700', color: colors.muted },
  link: { minHeight: 40, justifyContent: 'center' },
  linkText: { color: colors.selected, textDecorationLine: 'underline' },
  sub: { fontSize: fs(15), fontWeight: '800', color: colors.text, marginTop: sp(6) },
  item: { gap: sp(1) },
  body: { fontSize: type.body, fontWeight: '700', color: colors.text },
  meta: { fontSize: fs(16), fontWeight: '600', color: colors.muted },
  ok: { color: colors.ok },
  ended: { color: colors.stop },
}));

/** "Opener 2" and "Door 1" style chips for every door and opener across a customer's houses; tap one for its history and warranty. */
export function CustomerEquipmentChips({ partnerId, now = Date.now, onDark }: { partnerId: number | undefined; now?: () => number; onDark?: boolean }) {
  const { client } = useOdoo();
  const [equipment, setEquipment] = useState<HouseEquipment[]>([]);
  useEffect(() => {
    if (!client || !partnerId) return;
    let live = true;
    readSaved<HouseEquipment[]>(HOUSE_STORAGE_KEY, `c${partnerId}`).then((s) => live && s && setEquipment((e) => (e.length ? e : s)));
    fetchCustomerEquipment(client, partnerId)
      .then((list) => {
        if (!live) return;
        setEquipment(list);
        writeSaved(HOUSE_STORAGE_KEY, `c${partnerId}`, list);
      })
      .catch((e) => log.warn('odoo', `customer equipment: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      live = false;
    };
  }, [client, partnerId]);
  return <ChipList equipment={equipment} now={now} onDark={onDark} testID="customer-equipment-chips" />;
}

/** The invoice a "Sold: date (invoice X)" line points to, when it is on this phone. */
function soldInvoice(line: string, invoices: Invoice[]): Invoice | undefined {
  const m = /^Sold: .*\(invoice (.+)\)$/.exec(line);
  return m ? invoices.find((i) => invoiceNo(i) === m[1] || i.number === m[1]) : undefined;
}

const openSold = (inv: Invoice, jobs: { id: string }[]) => router.push(jobs.some((j) => j.id === inv.jobId) ? { pathname: '/job/[id]', params: { id: inv.jobId } } : { pathname: '/invoice/[id]', params: { id: inv.id } });

/** What the closed House card says: "2 on file · 1 in warranty · last visit Dec 9". */
export function houseLine(house: House, now: number): string {
  const covered = house.equipment.filter((e) => warrantyStatus(e, now)?.active).length;
  const parts = [house.equipment.length ? `${house.equipment.length} on file` : '', covered ? `${covered} in warranty` : '', house.lastVisit ? `last visit ${formatJobDate(house.lastVisit)}` : ''].filter(Boolean);
  return parts.join(' · ') || (house.visits.length ? `${house.visits.length} ${house.visits.length === 1 ? 'visit' : 'visits'}` : 'Nothing on file yet');
}

function ChipList({ equipment, now, onDark, testID = 'equipment-chips' }: { equipment: HouseEquipment[]; now: () => number; onDark?: boolean; testID?: string }) {
  const styles = useStyles()
  const chipStyles = useChipStyles();
  const [open, setOpen] = useState<number | null>(null);
  const { invoices } = useInvoices();
  const { jobs } = useJobs();
  if (equipment.length === 0) return null;
  const sel = equipment.find((e) => e.id === open);
  const w = sel ? warrantyStatus(sel, now()) : null;
  return (
    <View style={chipStyles.wrap} testID={testID}>
      <View style={chipStyles.row}>
        {equipment.map((e) => (
          <Pressable
            key={e.id}
            onPress={() => setOpen(open === e.id ? null : e.id)}
            accessibilityRole="button"
            accessibilityState={{ selected: open === e.id }}
            testID={`equipment-chip-${e.id}`}
            style={[chipStyles.chip, onDark && chipStyles.chipDark, open === e.id && chipStyles.chipOn]}
          >
            <Icon name={/opener|operator/i.test(e.name) ? 'opener' : 'door'} size={16} color={open === e.id ? colors.onSelected : onDark ? colors.onHead : colors.selected} />
            <Text style={[chipStyles.chipText, onDark && chipStyles.chipTextDark, open === e.id && chipStyles.chipTextOn]} numberOfLines={1}>
              {e.name}
            </Text>
          </Pressable>
        ))}
      </View>
      {sel ? (
        <View style={chipStyles.detail} testID={`equipment-detail-${sel.id}`}>
          <Text style={chipStyles.detailTitle}>{sel.name}</Text>
          {w ? <Text style={[chipStyles.detailLine, w.active ? styles.ok : styles.ended]}>{w.text}</Text> : null}
          {sel.lines.filter((l) => !/^Warranty on /.test(l)).map((l, i) => {
            const inv = soldInvoice(l, invoices);
            return inv ? (
              <Pressable key={i} onPress={() => openSold(inv, jobs)} accessibilityRole="link" testID={`equipment-sold-${sel.id}`} style={chipStyles.soldLink}>
                <Text style={[chipStyles.detailLine, chipStyles.linkText]}>{l} ›</Text>
              </Pressable>
            ) : (
              <Text key={i} style={chipStyles.detailLine}>
                {l}
              </Text>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const useChipStyles = makeStyles(() => ({
  wrap: { gap: sp(8) },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: sp(8) },
  chip: { flexDirection: 'row', alignItems: 'center', gap: sp(6), minHeight: 36, paddingHorizontal: sp(12), borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: bw(1), borderColor: colors.line },
  chipDark: { backgroundColor: 'rgba(255,255,255,0.18)', borderColor: 'rgba(255,255,255,0.25)' },
  chipOn: { backgroundColor: colors.selected, borderColor: colors.selected },
  chipText: { fontSize: fs(14), fontWeight: '700', color: colors.selected, maxWidth: 180 },
  chipTextDark: { color: colors.onHead },
  chipTextOn: { color: colors.onSelected },
  detail: { backgroundColor: colors.card, borderRadius: radius.field, padding: sp(12), gap: sp(2), borderWidth: bw(1), borderColor: colors.line },
  detailTitle: { fontSize: fs(16), fontWeight: '800', color: colors.text },
  soldLink: { minHeight: 36, justifyContent: 'center' },
  linkText: { color: colors.selected, textDecorationLine: 'underline' },
  detailLine: { fontSize: fs(15), fontWeight: '600', color: colors.muted },
}));
