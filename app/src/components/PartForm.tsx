import { ReactNode, useEffect, useState } from 'react';
import { Pressable, ScrollView, Switch, TextInput as RNTextInput, View } from 'react-native';
import { Text, TextInput } from './AppText';
import { colors, radius, touch, type, bw, fs, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

/**
 * Small form pieces for the part editor (and any page like it): every field has its label above it,
 * every piece of text sets its own color so it reads on dark and light, and long lists open as a
 * tidy list instead of a row that scrolls sideways.
 */

/** A grouped block with an optional heading. */
export function FormCard({ title, children, testID }: { title?: string; children: ReactNode; testID?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.card} testID={testID}>
      {title ? <Text style={styles.cardTitle}>{title}</Text> : null}
      {children}
    </View>
  );
}

/** A label above whatever goes in it, with an optional one-line hint under the label. */
export function LabeledField({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {children}
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/** A typed text, label above. */
export function LabeledText({ label, hint, value, onChange, testID, editable = true, multiline }: { label: string; hint?: string; value: string; onChange: (v: string) => void; testID?: string; editable?: boolean; multiline?: boolean }) {
  const styles = useStyles();
  return (
    <LabeledField label={label} hint={hint}>
      <TextInput value={value} onChangeText={onChange} accessibilityLabel={label} testID={testID} editable={editable} multiline={multiline} placeholderTextColor={colors.muted} style={[styles.input, multiline && styles.multi, !editable && styles.inputOff]} />
    </LabeledField>
  );
}

/** A typed number, label above. `prefix` shows in front of the number ("$"). */
export function LabeledNumber({ label, hint, value, onChange, testID, prefix, suffix, editable = true }: { label: string; hint?: string; value: string; onChange: (v: string) => void; testID?: string; prefix?: string; suffix?: string; editable?: boolean }) {
  const styles = useStyles();
  // Keep what is being typed ("12." on its way to "12.5") so the point isn't eaten; take the outside value back when it really differs.
  const [text, setText] = useState(value);
  useEffect(() => {
    setText((t) => (parseFloat(t) === parseFloat(value) || (t.trim() === '' && value === '0') ? t : value));
  }, [value]);
  return (
    <LabeledField label={label} hint={hint}>
      <View style={[styles.input, styles.numWrap, !editable && styles.inputOff]}>
        {prefix ? <Text style={styles.affix}>{prefix}</Text> : null}
        <RNTextInput
          value={text}
          onChangeText={(t) => {
            const clean = t.replace(/[^0-9.]/g, '');
            setText(clean);
            onChange(clean);
          }}
          keyboardType="decimal-pad"
          accessibilityLabel={label}
          testID={testID}
          editable={editable}
          placeholderTextColor={colors.muted}
          style={styles.numInput}
        />
        {suffix ? <Text style={styles.affix}>{suffix}</Text> : null}
      </View>
    </LabeledField>
  );
}

/** A label on the left and a switch on the right, in one even row. */
export function ToggleRow({ label, hint, value, onChange, testID, editable = true }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; testID?: string; editable?: boolean }) {
  const styles = useStyles();
  return (
    <View style={styles.toggleRow}>
      <View style={{ flex: 1, gap: sp(2) }}>
        <Text style={styles.toggleLabel}>{label}</Text>
        {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      </View>
      <Switch value={value} onValueChange={onChange} disabled={!editable} testID={testID} trackColor={{ true: colors.selected, false: colors.line }} thumbColor="#FFFFFF" {...({ activeThumbColor: '#FFFFFF' } as object)} />
    </View>
  );
}

/** A fact: the name on the left, its value on the right. */
export function InfoRow({ label, value, testID }: { label: string; value: string; testID?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.info} testID={testID}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

/** A plain readable line of text (never inherits a color that vanishes on dark). */
export function Line({ children, muted, testID }: { children: ReactNode; muted?: boolean; testID?: string }) {
  const styles = useStyles();
  return <Text style={[styles.line, muted && styles.lineMuted]} testID={testID}>{children}</Text>;
}

export interface PickOption {
  id: number;
  name: string;
}

/**
 * Pick one (or several) from a long list. Shows what is chosen in plain readable text with a Change button;
 * Change opens the whole list, one row each with the full name and a check mark, so nothing is cut off.
 */
export function PickField({ label, hint, options, values, onChange, multi, noneLabel = 'Not set', clearLabel, editable = true, testID }: {
  label: string;
  hint?: string;
  options: PickOption[];
  values: number[];
  onChange: (ids: number[]) => void;
  multi?: boolean;
  noneLabel?: string;
  /** Single pick only: adds a first row that clears the choice. */
  clearLabel?: string;
  editable?: boolean;
  testID: string;
}) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const chosen = options.filter((o) => values.includes(o.id)).map((o) => o.name);
  const toggle = (id: number) => {
    if (multi) onChange(values.includes(id) ? values.filter((v) => v !== id) : [...values, id]);
    else {
      onChange([id]);
      setOpen(false);
    }
  };
  return (
    <LabeledField label={label} hint={hint}>
      <View style={styles.pickBox}>
        <View style={styles.pickHead}>
          <Text style={[styles.pickValue, !chosen.length && styles.pickNone]} testID={`${testID}-chosen`}>{chosen.length ? chosen.join(', ') : noneLabel}</Text>
          {editable && options.length > 0 ? (
            <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" accessibilityLabel={`${open ? 'Close' : 'Change'} ${label}`} testID={`${testID}-change`} style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}>
              <Text style={styles.smallBtnText}>{open ? 'Done' : 'Change'}</Text>
            </Pressable>
          ) : null}
        </View>
        {open ? (
          <View style={styles.list} testID={testID}>
            <ScrollView nestedScrollEnabled style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled">
              {!multi && clearLabel ? <PickRow name={clearLabel} on={!values.length} onPress={() => { onChange([]); setOpen(false); }} testID={`${testID}-none`} /> : null}
              {options.map((o) => <PickRow key={o.id} name={o.name} on={values.includes(o.id)} onPress={() => toggle(o.id)} testID={`${testID}-${o.id}`} />)}
            </ScrollView>
          </View>
        ) : null}
      </View>
    </LabeledField>
  );
}

function PickRow({ name, on, onPress, testID }: { name: string; on: boolean; onPress: () => void; testID: string }) {
  const styles = useStyles();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} testID={testID} style={({ pressed }) => [styles.pickRow, on && styles.pickRowOn, pressed && styles.pressed]}>
      <Text style={[styles.pickRowText, on && styles.pickRowTextOn]}>{name}</Text>
      <Text style={[styles.check, on && styles.pickRowTextOn]}>{on ? '✓' : ''}</Text>
    </Pressable>
  );
}

/** A few short choices that always fit on one line, side by side, one lit. */
export function SegmentField<T extends string | number>({ label, options, value, onChange, testID, editable = true }: { label: string; options: { label: string; value: T }[]; value: T; onChange: (v: T) => void; testID?: string; editable?: boolean }) {
  const styles = useStyles();
  return (
    <LabeledField label={label}>
      <View style={styles.segs} testID={testID} accessibilityRole="radiogroup">
        {options.map((o, i) => {
          const on = o.value === value;
          return (
            <Pressable key={String(o.value)} disabled={!editable} onPress={() => onChange(o.value)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={[styles.seg, i > 0 && styles.segDivider, on && styles.segOn]}>
              <Text style={[styles.segText, on && styles.segTextOn]} numberOfLines={1}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </LabeledField>
  );
}

/**
 * The tab row. Every tab is always on screen: if they don't fit on one line the row wraps onto a second line,
 * so nothing is cut off and nothing needs scrolling to find.
 */
export function TabStrip<T extends string>({ tabs, value, onChange, testID }: { tabs: { label: string; value: T }[]; value: T; onChange: (v: T) => void; testID?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.tabsRow} testID={testID} accessibilityRole="tablist">
      {tabs.map((t) => {
        const on = t.value === value;
        return (
          <Pressable key={t.value} onPress={() => onChange(t.value)} accessibilityRole="tab" accessibilityState={{ selected: on }} testID={`${testID ?? 'tab'}-${t.value}`} style={({ pressed }) => [styles.tab, on && styles.tabOn, pressed && !on && styles.pressed]}>
            <Text style={[styles.tabText, on && styles.tabTextOn]} numberOfLines={1}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The pinned bottom bar: says plainly whether there is anything to save, then Discard and Save. */
export function SaveBar({ changed, busy, onDiscard, onSave }: { changed: boolean; busy: boolean; onDiscard: () => void; onSave: () => void }) {
  const styles = useStyles();
  return (
    <View style={styles.bar} testID="product-bar">
      <Text style={[styles.barStatus, changed && styles.barStatusOn]} testID="product-status">{changed ? 'You have unsaved changes' : 'No changes yet'}</Text>
      <View style={styles.barRow}>
        <Pressable onPress={onDiscard} disabled={!changed || busy} accessibilityRole="button" accessibilityState={{ disabled: !changed || busy }} testID="product-discard" style={({ pressed }) => [styles.barBtn, styles.barGhost, (!changed || busy) && styles.off, pressed && styles.pressed]}>
          <Text style={styles.barGhostText}>Discard</Text>
        </Pressable>
        <Pressable onPress={onSave} disabled={!changed || busy} accessibilityRole="button" accessibilityState={{ disabled: !changed || busy }} testID="product-save" style={({ pressed }) => [styles.barBtn, styles.barSave, (!changed || busy) && styles.off, pressed && styles.savePressed]}>
          <Text style={styles.barSaveText}>{busy ? 'Saving…' : 'Save'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const useStyles = makeStyles(() => ({
  card: { padding: sp(14), gap: sp(14), borderRadius: radius.card, backgroundColor: colors.card, borderWidth: bw(1), borderColor: colors.line },
  cardTitle: { fontSize: fs(13), fontWeight: '800', color: colors.muted, letterSpacing: 0.6, textTransform: 'uppercase' },
  field: { gap: sp(6) },
  label: { fontSize: fs(14), fontWeight: '700', color: colors.muted },
  hint: { fontSize: fs(13), fontWeight: '500', color: colors.muted, lineHeight: fs(18) },
  input: { minHeight: touch.min - 4, borderRadius: radius.field, borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(12), fontSize: type.body, fontWeight: '600', color: colors.text, backgroundColor: colors.bg },
  multi: { minHeight: touch.min * 1.6, paddingTop: sp(10), textAlignVertical: 'top' },
  inputOff: { opacity: 0.6 },
  numWrap: { flexDirection: 'row', alignItems: 'center', gap: sp(4) },
  numInput: { flex: 1, minWidth: 0, fontSize: type.body, fontWeight: '600', color: colors.text, paddingVertical: 0, height: touch.min - 8 },
  affix: { fontSize: type.body, fontWeight: '700', color: colors.muted },
  info: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: sp(12) },
  infoLabel: { fontSize: fs(15), fontWeight: '600', color: colors.muted },
  infoValue: { flexShrink: 1, fontSize: fs(16), fontWeight: '800', color: colors.text, textAlign: 'right' },
  line: { fontSize: fs(16), fontWeight: '600', color: colors.text, lineHeight: fs(22) },
  lineMuted: { color: colors.muted, fontWeight: '500' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: sp(12), minHeight: touch.min - 8 },
  toggleLabel: { fontSize: type.body, fontWeight: '700', color: colors.text },
  pickBox: { gap: sp(8) },
  pickHead: { flexDirection: 'row', alignItems: 'center', gap: sp(10), minHeight: touch.min - 8 },
  pickValue: { flex: 1, fontSize: type.body, fontWeight: '700', color: colors.text, lineHeight: fs(24) },
  pickNone: { color: colors.muted, fontWeight: '500' },
  smallBtn: { minHeight: touch.min - 10, paddingHorizontal: sp(16), borderRadius: radius.field, borderWidth: bw(1.5), borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  smallBtnText: { fontSize: fs(16), fontWeight: '800', color: colors.text },
  list: { borderRadius: radius.field, borderWidth: bw(1), borderColor: colors.line, overflow: 'hidden', backgroundColor: colors.bg },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: sp(10), minHeight: touch.min - 6, paddingHorizontal: sp(12), paddingVertical: sp(8), borderBottomWidth: 1, borderBottomColor: colors.line },
  pickRowOn: { backgroundColor: colors.selected },
  pickRowText: { flex: 1, fontSize: fs(16), fontWeight: '600', color: colors.text, lineHeight: fs(22) },
  pickRowTextOn: { color: colors.onSelected, fontWeight: '800' },
  check: { width: sp(20), textAlign: 'center', fontSize: fs(18), fontWeight: '800', color: colors.text },
  pressed: { backgroundColor: colors.info },
  segs: { flexDirection: 'row', borderRadius: radius.field, borderWidth: bw(1.5), borderColor: colors.border, overflow: 'hidden', backgroundColor: colors.bg },
  seg: { flex: 1, minHeight: touch.min - 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: sp(4) },
  segDivider: { borderLeftWidth: 1, borderLeftColor: colors.border },
  segOn: { backgroundColor: colors.selected },
  segText: { fontSize: fs(16), fontWeight: '700', color: colors.text },
  segTextOn: { color: colors.onSelected, fontWeight: '800' },
  tabsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: sp(8) },
  tab: { minHeight: touch.min - 12, paddingHorizontal: sp(12), borderRadius: 999, alignItems: 'center', justifyContent: 'center', borderWidth: bw(1.5), borderColor: colors.line, backgroundColor: colors.card },
  tabOn: { backgroundColor: colors.selected, borderColor: colors.selected },
  tabText: { fontSize: fs(16), fontWeight: '700', color: colors.text },
  tabTextOn: { color: colors.onSelected, fontWeight: '800' },
  bar: { gap: sp(6), padding: sp(10), paddingTop: sp(8) },
  barStatus: { fontSize: fs(13), fontWeight: '600', color: colors.muted, textAlign: 'center' },
  barStatusOn: { color: colors.warn, fontWeight: '800' },
  barRow: { flexDirection: 'row', gap: sp(10) },
  barBtn: { flex: 1, minHeight: touch.min, borderRadius: radius.field, alignItems: 'center', justifyContent: 'center' },
  barGhost: { borderWidth: bw(1.5), borderColor: colors.border, backgroundColor: colors.card },
  barGhostText: { fontSize: type.body, fontWeight: '800', color: colors.text },
  barSave: { flex: 1.4, backgroundColor: colors.selected },
  savePressed: { opacity: 0.85 },
  barSaveText: { fontSize: type.body, fontWeight: '800', color: colors.onSelected },
  off: { opacity: 0.4 },
}));
