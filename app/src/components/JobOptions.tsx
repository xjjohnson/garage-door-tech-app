import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from './AppText';
import { addEstimate, awaitingPick, estimateName, EstimateSet, openEstimates, pickEstimate, removeEstimate, switchTo } from '../lib/estimates';
import { invoiceStatus } from '../lib/invoices';
import { Job } from '../lib/jobs';
import { makeStyles } from '../lib/makeStyles';
import { formatMoney } from '../lib/prices';
import { currentTotals, EMPTY_TICKET, estimateTotals, isText, newLineId, signedNow, Ticket, TicketLine } from '../lib/ticket';
import { useInvoices } from '../lib/useInvoices';
import { useJobs } from '../lib/useJobs';
import { usePriceSheet } from '../lib/usePriceSheet';
import { colors, radius, touch, type, bw, fs, sp } from '../theme';
import { Pill } from './Buttons';

const names = (lines: TicketLine[]) => lines.map((l) => (l.qty === 1 ? l.name : `${l.qty} × ${l.name}`)).join('; ');

/** Where an option stands, in a word. */
function standing(t: Ticket, invoiced: boolean): string {
  if (invoiced) return 'Invoiced';
  if (signedNow(t)) return 'Signed';
  if (t.pickedAt) return 'Picked';
  return t.estimateAt ? 'Estimate' : 'Draft';
}

/**
 * The job's ticket as cards, one for each option still on offer: its labor, its
 * parts and the total. Tap one to open it as the ticket; Add option starts
 * another beside it.
 */
export function JobOptions({ job, now }: { job: Job; now: () => number }) {
  const styles = useStyles();
  const { setEstimates } = useJobs();
  const { invoices } = useInvoices();
  const { sheet } = usePriceSheet();
  const [menu, setMenu] = useState<string | null>(null);
  const ticket = job.ticket ?? EMPTY_TICKET;
  const set: EstimateSet = { ticket, others: job.estimates ?? [] };
  const invoiced = invoices.some((i) => i.jobId === job.id && invoiceStatus(i) !== 'void');
  const list = [ticket, ...openEstimates(set.others)];
  const many = list.length > 1;
  const mkId = () => newLineId(now());
  const openTicket = () => router.push({ pathname: '/ticket/[id]', params: { id: job.id } });
  const change = (fn: (s: EstimateSet) => EstimateSet) => {
    setMenu(null);
    setEstimates(job.id, fn);
  };
  // In number order, whichever one is being worked on.
  const cards = list.map((t, i) => ({ t, name: many ? estimateName(t, i) : t.title?.trim() ? estimateName(t, i) : 'Ticket' }));
  if (many) cards.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  return (
    <View style={styles.stack} testID="job-options">
      {cards.map(({ t, name }) => {
        const active = t === ticket;
        const key = t.id ?? 'ticket';
        const lines = t.lines.filter((l) => !isText(l));
        const labor = lines.filter((l) => l.kind === 'service');
        const parts = lines.filter((l) => l.kind !== 'service');
        const exact = currentTotals(t);
        const total = (exact ?? estimateTotals(t, sheet.taxPercent)).total;
        return (
          <View key={key} style={styles.card} testID={`job-option-${key}`}>
            <View style={styles.top}>
              {lines.length > 0 ? <Text style={styles.tag}>{standing(t, invoiced && active)}</Text> : null}
              <View style={styles.grow} />
              {many && !invoiced ? (
                <Pressable onPress={() => setMenu(menu === key ? null : key)} accessibilityRole="button" accessibilityLabel={`${name}, more choices`} accessibilityState={{ expanded: menu === key }} testID={`job-option-menu-${key}`} style={styles.dotsBox}>
                  <Text style={styles.dots}>⋮</Text>
                </Pressable>
              ) : null}
            </View>
            {menu === key ? (
              <View style={styles.pills}>
                {awaitingPick(set) && lines.length > 0 ? <Pill label="Customer picked this" onPress={() => change((s) => pickEstimate(s, t.id, now(), mkId))} testID={`job-option-pick-${key}`} /> : null}
                {t.id ? <Pill label="Remove" onPress={() => change((s) => removeEstimate(s, t.id!, now()))} testID={`job-option-remove-${key}`} /> : null}
              </View>
            ) : null}
            <Pressable
              onPress={() => {
                if (!active && invoiced) return;
                if (!active) change((s) => switchTo(s, t.id!, mkId));
                openTicket();
              }}
              accessibilityRole="button"
              accessibilityHint="Opens it to add or change what's on it"
              testID={active ? 'job-open-ticket' : `job-option-open-${key}`}
              style={({ pressed }) => [styles.body, pressed && styles.pressed]}
            >
              <Text style={styles.name}>{name}</Text>
              {lines.length === 0 ? <Text style={styles.meta}>Nothing on it yet. Tap to add labor and parts from the price book.</Text> : null}
              {labor.length > 0 ? (
                <View>
                  <Text style={styles.label}>Labor</Text>
                  <Text style={styles.text}>{names(labor)}</Text>
                </View>
              ) : null}
              {parts.length > 0 ? (
                <View>
                  <Text style={styles.label}>Parts</Text>
                  <Text style={styles.text}>{names(parts)}</Text>
                </View>
              ) : null}
              {signedNow(t) ? <Text style={styles.signed}>✓ Signed by {t.signed!.by || 'the customer'}</Text> : null}
              {lines.length > 0 ? (
                <View style={styles.total}>
                  <Text style={styles.name}>{exact ? 'Total with tax' : 'Total, estimated tax'}</Text>
                  <Text style={styles.name} testID={`job-option-total-${key}`}>{formatMoney(total)}</Text>
                </View>
              ) : null}
            </Pressable>
          </View>
        );
      })}
      {!invoiced && ticket.lines.length > 0 ? (
        <Pressable
          onPress={() => {
            change((s) => addEstimate(s, { lines: [] }, mkId));
            openTicket();
          }}
          accessibilityRole="button"
          accessibilityHint="Starts another estimate beside this one, for the customer to choose from"
          testID="job-option-add"
          style={({ pressed }) => [styles.add, pressed && styles.pressed]}
        >
          <Text style={styles.addText}>+ Add option</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(12) },
  grow: { flex: 1 },
  card: { backgroundColor: colors.card, borderRadius: radius.card, borderWidth: bw(1), borderColor: colors.line, padding: sp(14), gap: sp(6) },
  top: { flexDirection: 'row', alignItems: 'center' },
  tag: { fontSize: fs(14), fontWeight: '800', color: colors.text, backgroundColor: colors.info, paddingHorizontal: sp(10), paddingVertical: sp(3), borderRadius: 8, overflow: 'hidden' },
  dotsBox: { width: 44, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  dots: { fontSize: fs(22), fontWeight: '800', color: colors.text },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: sp(8) },
  body: { gap: sp(8) },
  name: { fontSize: fs(19), fontWeight: '800', color: colors.text },
  label: { fontSize: fs(15), fontWeight: '800', color: colors.muted },
  text: { fontSize: type.body, fontWeight: '600', color: colors.text },
  meta: { fontSize: fs(16), fontWeight: '600', color: colors.muted },
  signed: { fontSize: fs(15), fontWeight: '800', color: colors.selected },
  total: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: sp(8), borderTopWidth: 1, borderTopColor: colors.line, paddingTop: sp(10) },
  add: { minHeight: touch.min, alignItems: 'center', justifyContent: 'center', borderRadius: radius.card, borderWidth: bw(1), borderColor: colors.line, backgroundColor: colors.card },
  addText: { fontSize: type.body, fontWeight: '800', color: colors.selected },
  pressed: { opacity: 0.7 },
}));
