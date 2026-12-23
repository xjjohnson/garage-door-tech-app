import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text, TextInput } from './AppText';
import { awaitingPick, bringBack, choosing, EstimateSet, estimateName, pickEstimate, removeEstimate, renameEstimate, switchTo } from '../lib/estimates';
import { formatMoney } from '../lib/prices';
import { formatJobDate } from '../lib/jobs';
import { currentTotals, estimateTotals, signedNow, Ticket } from '../lib/ticket';
import { colors, type, bw, fs, rad, sp, touch } from '../theme';
import { Pill } from './Buttons';
import { SectionTitle } from './controls';
import { makeStyles } from '../lib/makeStyles';

/** What the customer would pay for an estimate: Odoo's total when it has priced it, else the phone's guess. */
const totalOf = (t: Ticket, taxPercent: string) => (currentTotals(t) ?? estimateTotals(t, taxPercent)).total;

/** Whose signature is on an estimate, or that it changed since. */
function Signed({ t, testID }: { t: Ticket; testID: string }) {
  const styles = useStyles();
  if (!t.signed) return null;
  const ok = signedNow(t);
  return (
    <Text style={ok ? styles.signed : styles.meta} testID={testID}>
      {ok ? `✓ Signed by ${t.signed.by || 'the customer'} on ${formatJobDate(t.signed.at)}${t.signed.sent ? ' · saved on the quotation in Odoo' : ''}` : 'Changed since the customer signed. Have them sign again.'}
    </Text>
  );
}

/**
 * A job's estimates: Good, Better and Best, or a repair against a replacement,
 * each its own quotation in Odoo. Tap one to work on it; the open one's lines
 * are below. The customer chooses and signs in the customer view; picking one
 * here does the same without a signature. The rest are declined (cancelled in
 * Odoo, kept here as Declined).
 */
export function EstimatesPanel({ set, taxPercent, locked, onChange, now }: { set: EstimateSet; taxPercent: string; locked: boolean; onChange: (fn: (s: EstimateSet) => EstimateSet) => void; now: () => number }) {
  const styles = useStyles();
  const [renaming, setRenaming] = useState(false);
  const list = [set.ticket, ...set.others];
  const waiting = awaitingPick(set);
  const mkId = () => `e${now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  if (list.length === 1) return set.ticket.signed ? <Signed t={set.ticket} testID="estimate-signed-single" /> : null;
  return (
    <View style={styles.box} testID="estimates">
      <SectionTitle>{waiting ? `${choosing(set)} options` : 'Options'}</SectionTitle>
      {list.map((t, i) => {
        const active = t.id === set.ticket.id;
        const declined = !!t.declinedAt;
        const canOpen = !active && !declined && !locked;
        return (
          <View key={t.id ?? 'ticket'} style={[styles.card, active && styles.cardOn, declined && styles.cardOff]} testID={`estimate-${t.id}`}>
            <Pressable disabled={!canOpen} onPress={() => { setRenaming(false); onChange((s) => switchTo(s, t.id!, mkId)); }} accessibilityRole="button" accessibilityState={{ selected: active, disabled: !canOpen }} accessibilityHint={canOpen ? 'Opens it to work on' : undefined} testID={`estimate-open-${t.id}`} style={({ pressed }) => [styles.top, pressed && styles.pressed]}>
              <View style={styles.grow}>
                <Text style={styles.name}>{estimateName(t, i)}</Text>
                <Text style={styles.meta}>
                  {declined ? 'Declined' : t.pickedAt ? 'Picked by the customer' : active ? 'Open below' : 'Tap to open'}
                  {declined && t.cancelPending ? ' · cancelling in Odoo when online' : ''}
                </Text>
              </View>
              <Text style={[styles.amount, declined && styles.struck]}>{formatMoney(totalOf(t, taxPercent))}</Text>
            </Pressable>
            <Signed t={t} testID={`estimate-signed-${t.id}`} />
            {active && renaming && !locked ? (
              <TextInput
                value={t.title ?? ''}
                onChangeText={(v) => t.id && onChange((s) => renameEstimate(s, s.ticket.id!, v))}
                onEndEditing={() => setRenaming(false)}
                onSubmitEditing={() => setRenaming(false)}
                placeholder="Name this option (Good, Replace it...)"
                placeholderTextColor={colors.muted}
                accessibilityLabel="Option name"
                testID="estimate-name"
                style={styles.input}
                autoFocus
              />
            ) : null}
            {!locked && (active || declined) ? (
              <View style={styles.pills}>
                {active && !declined && !t.pickedAt && waiting && t.lines.length > 0 ? <Pill label="Customer picked this" onPress={() => onChange((s) => pickEstimate(s, t.id, now(), mkId))} testID={`estimate-pick-${t.id}`} /> : null}
                {active && !renaming ? <Pill label="Rename" onPress={() => setRenaming(true)} testID="estimate-rename" /> : null}
                {active ? <Pill label="Remove" onPress={() => onChange((s) => removeEstimate(s, t.id!, now()))} testID={`estimate-remove-${t.id}`} /> : null}
                {declined ? <Pill label="Bring back" onPress={() => onChange((s) => bringBack(s, t.id!, mkId))} testID={`estimate-back-${t.id}`} /> : null}
              </View>
            ) : null}
          </View>
        );
      })}
      {waiting && !locked ? <Text style={styles.meta} testID="estimates-waiting">Tap Show the customer to let them choose and sign. Create invoice picks the open one.</Text> : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  box: { gap: sp(8) },
  card: { borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.line, backgroundColor: colors.card, paddingHorizontal: sp(14), paddingVertical: sp(10), gap: sp(6) },
  cardOn: { borderColor: colors.selected },
  cardOff: { opacity: 0.6 },
  top: { flexDirection: 'row', alignItems: 'center', gap: sp(8), minHeight: 44 },
  grow: { flex: 1 },
  name: { fontSize: type.body, fontWeight: '800', color: colors.text },
  amount: { fontSize: type.value, fontWeight: '800', color: colors.text },
  struck: { textDecorationLine: 'line-through' },
  meta: { fontSize: fs(15), fontWeight: '600', color: colors.muted },
  signed: { fontSize: fs(15), fontWeight: '800', color: colors.selected },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: sp(8) },
  pressed: { opacity: 0.7 },
  input: { minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(14), fontSize: type.body, fontWeight: '700', color: colors.text, backgroundColor: colors.bg },
}));
