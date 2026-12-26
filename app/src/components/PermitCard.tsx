import { useState } from 'react';
import { View } from 'react-native';
import { Text, TextInput } from './AppText';
import { ChipRow } from './controls';
import { EMPTY_PERMIT, isDate, Permit, PermitResult, PermitWho, RESULT_LABEL, usuallyNeedsPermit, WHO_LABEL } from '../lib/permit';
import { makeStyles } from '../lib/makeStyles';
import { colors, touch, type, bw, fs, rad, sp } from '../theme';

/**
 * The permit and city inspection on an electrical job. Who pulls the permit
 * is a switch: when we do, the full tracker shows (number, filed date,
 * inspection date, result); when the customer or GC does, only the result
 * and a note. Saved on the job; Odoo gets a note and an inspection to-do.
 */
export function PermitCard({ what, permit, onChange }: { what: string | undefined; permit: Permit | undefined; onChange: (p: Permit | undefined) => void }) {
  const styles = useStyles();
  const [open, setOpen] = useState(!!permit);
  const hint = !permit && usuallyNeedsPermit(what);
  if (!open && !permit) {
    return (
      <View style={styles.card} testID="permit-card">
        <Text style={styles.title}>Permit and city inspection</Text>
        {hint ? <Text style={styles.warn} testID="permit-hint">This kind of job usually needs a permit.</Text> : <Text style={styles.note}>Track the permit and the city inspection on this job.</Text>}
        <Text onPress={() => { setOpen(true); onChange({ ...EMPTY_PERMIT }); }} accessibilityRole="button" style={styles.link} testID="permit-start">Add a permit</Text>
      </View>
    );
  }
  const p = permit ?? EMPTY_PERMIT;
  const set = (patch: Partial<Permit>) => onChange({ ...p, ...patch });
  const full = p.who === 'us';
  const bad = (v: string) => v !== '' && !isDate(v);
  return (
    <View style={styles.card} testID="permit-card">
      <Text style={styles.title}>Permit and city inspection</Text>
      <ChipRow<PermitWho> options={(['us', 'other', 'none'] as PermitWho[]).map((w) => ({ label: WHO_LABEL[w], value: w }))} value={p.who} onChange={(who) => set({ who })} testID="permit-who" />
      {p.who !== 'none' ? (
        <>
          {full ? (
            <>
              <Text style={styles.label}>Permit number</Text>
              <TextInput value={p.number} onChangeText={(number) => set({ number })} accessibilityLabel="Permit number" placeholderTextColor={colors.muted} style={styles.input} testID="permit-number" />
              <Text style={styles.label}>Filed on (year-month-day)</Text>
              <TextInput value={p.filed} onChangeText={(filed) => set({ filed })} placeholder="2026-12-30" accessibilityLabel="Filed on" placeholderTextColor={colors.muted} style={[styles.input, bad(p.filed) && styles.badInput]} testID="permit-filed" />
            </>
          ) : null}
          <Text style={styles.label}>City inspection on (year-month-day)</Text>
          <TextInput value={p.inspect} onChangeText={(inspect) => set({ inspect })} placeholder="2027-01-05" accessibilityLabel="City inspection date" placeholderTextColor={colors.muted} style={[styles.input, bad(p.inspect) && styles.badInput]} testID="permit-inspect" />
          {bad(p.filed) || bad(p.inspect) ? <Text style={styles.warn} testID="permit-date-warn">Dates look like 2026-12-30.</Text> : null}
          <Text style={styles.label}>Inspection result</Text>
          <ChipRow<PermitResult> options={[{ label: 'Not yet', value: '' as PermitResult }, ...(['passed', 'failed', 'corrections'] as const).map((r) => ({ label: RESULT_LABEL[r], value: r as PermitResult }))]} value={p.result} onChange={(result) => set({ result })} testID="permit-result" />
          <Text style={styles.label}>Notes</Text>
          <TextInput value={p.notes} onChangeText={(notes) => set({ notes })} multiline accessibilityLabel="Permit notes" placeholderTextColor={colors.muted} style={styles.input} testID="permit-notes" />
          {full ? <Text style={styles.note}>A meter change can add 1 to 3 weeks for the utility. Ask the power company early.</Text> : null}
        </>
      ) : null}
      <Text onPress={() => { setOpen(false); onChange(undefined); }} accessibilityRole="button" style={styles.link} testID="permit-remove">Remove the permit card</Text>
    </View>
  );
}

const useStyles = makeStyles(() => ({
  card: { padding: sp(14), gap: sp(8), borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, backgroundColor: colors.card },
  title: { fontSize: type.body, fontWeight: '800', color: colors.text },
  label: { fontSize: fs(16), fontWeight: '700', color: colors.muted },
  note: { fontSize: fs(16), color: colors.muted, lineHeight: fs(22) },
  warn: { fontSize: fs(16), fontWeight: '700', color: colors.warn },
  link: { minHeight: touch.min, textAlignVertical: 'center', fontSize: fs(16), fontWeight: '800', color: colors.text, textDecorationLine: 'underline' },
  input: { minHeight: touch.min, borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(12), fontSize: type.body, color: colors.text, backgroundColor: colors.bg },
  badInput: { borderColor: colors.stop },
}));
