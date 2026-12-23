import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { KeyboardBackdrop } from '../components/KeyboardBackdrop';
import { ChipRow, MeasureField } from '../components/controls';
import { readCategories } from '../lib/odooStock';
import { cents } from '../lib/prices';
import { categoriesOf, categoryName, isLow, OTHER_CATEGORY, orders, StockItem, TruckLink } from '../lib/stock';
import { useOdoo } from '../lib/useOdoo';
import { NewStockItem } from '../lib/useStock';
import { colors, touch, type, bw, fs, rad, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

/** Picks which Odoo location is this tech's truck. */
export function TruckSheet({ trucks, current, onPick, onCancel }: { trucks: TruckLink[] | null; current?: number; onPick: (t: TruckLink) => void; onCancel: () => void }) {
  const styles = useStyles();
  if (!trucks || trucks.length === 0) return null;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={styles.sheet} testID="truck-sheet">
          <View style={styles.titleRow}>
            <Text style={styles.sheetTitle}>Which truck is yours?</Text>
            <Pressable onPress={onCancel} style={styles.cancel} accessibilityRole="button" testID="truck-sheet-cancel">
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
          <Text style={styles.meta}>Each tech has their own Inventory location in Odoo. Switching brings in that truck's counts from Odoo.</Text>
          <ScrollView contentContainerStyle={styles.fields}>
            {trucks.map((t) => (
              <Action key={t.locationId} label={`${t.name}${t.locationId === current ? ' (now)' : ''}`} primary={t.locationId === current} onPress={() => onPick(t)} testID={`truck-${t.locationId}`} />
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** Sets an item's count after a scan: type it, or step it with - and +. */
export function CountSheet({ item, prompt, saveLabel = 'Save count', onSave, onCancel }: { item: StockItem | null; prompt?: string; saveLabel?: string; onSave: (n: number) => void; onCancel: () => void }) {
  const styles = useStyles();
  const [n, setN] = useState(0);
  useEffect(() => {
    if (item) setN(item.onHand);
  }, [item]);
  if (!item) return null;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={styles.sheet} testID="count-sheet">
          <View style={styles.titleRow}>
            <Text style={styles.sheetTitle}>{item.name}</Text>
            <Pressable onPress={onCancel} style={styles.cancel} accessibilityRole="button" testID="count-cancel">
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
          <Text style={styles.meta}>{prompt ?? `How many are on the truck? The app had ${item.onHand}.`}</Text>
          <View style={styles.row}>
            <Action label="−" grow onPress={() => setN((x) => Math.max(0, x - 1))} testID="count-minus" accessibilityLabel="One less" />
            <Text style={styles.count} testID="count-value">
              {n}
            </Text>
            <Action label="+" grow onPress={() => setN((x) => x + 1)} testID="count-plus" accessibilityLabel="One more" />
          </View>
          <Pressable onPress={() => onSave(n)} accessibilityRole="button" testID="count-save" style={({ pressed }) => [styles.save, pressed && styles.pressed]}>
            <Text style={styles.saveText}>{saveLabel}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

export function Row({ i, unsent, readOnly, onAdjust, onEdit, scrap }: { i: StockItem; unsent?: boolean; readOnly?: boolean; onAdjust: (by: number) => void; onEdit: () => void; scrap?: () => void }) {
  const [armed, setArmed] = useState(false);
  const styles = useStyles();
  const low = isLow(i);
  return (
    <View style={[styles.item, low && styles.low]} testID={`stock-${i.id}`}>
      <Pressable onPress={readOnly ? undefined : onEdit} disabled={readOnly} accessibilityRole={readOnly ? undefined : 'button'} accessibilityHint={readOnly ? undefined : 'Edit this item'} testID={`stock-edit-${i.id}`}>
        <Text style={styles.name}>{i.name}</Text>
        <Text style={styles.meta}>
          {low ? 'LOW · ' : ''}reorder at {i.min}, fill to {i.par}
          {i.supplier ? ` · ${i.supplier}` : ''}
        </Text>
        {unsent ? (
          <Text style={styles.unsent} testID={`stock-unsent-${i.id}`}>
            Odoo has {i.syncedOnHand ?? 0}: not sent yet
          </Text>
        ) : null}
      </Pressable>
      <View style={styles.row}>
        {readOnly ? null : <Action label="−" grow onPress={() => onAdjust(-1)} testID={`stock-minus-${i.id}`} accessibilityLabel={`One less ${i.name}`} />}
        <Text style={[styles.count, readOnly && styles.grow]} testID={`stock-count-${i.id}`}>
          {readOnly ? `${i.onHand} on the truck` : i.onHand}
        </Text>
        {readOnly ? null : <Action label="+" grow onPress={() => onAdjust(1)} testID={`stock-plus-${i.id}`} accessibilityLabel={`One more ${i.name}`} />}
      </View>
      {scrap && i.onHand > 0 ? (
        <Action
          label={armed ? 'Tap again: scrap one in Odoo' : 'Scrap one (broken)'}
          onPress={() => {
            if (!armed) return setArmed(true);
            setArmed(false);
            scrap();
          }}
          testID={`stock-scrap-${i.id}`}
        />
      ) : null}
    </View>
  );
}

export function ItemSheet({
  value,
  isNew,
  suppliers,
  onSave,
  onCancel,
  onDelete,
}: {
  value: NewStockItem | null;
  isNew: boolean;
  suppliers: string[];
  onSave: (i: NewStockItem) => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const styles = useStyles();
  const [f, setF] = useState<NewStockItem | null>(value);
  const [cost, setCost] = useState('');
  const { client: odooClient } = useOdoo();
  const [odooCategories, setOdooCategories] = useState<string[]>([]);
  // The categories Odoo has, to sort a part that isn't in Odoo yet.
  useEffect(() => {
    if (odooClient && value) readCategories(odooClient).then(setOdooCategories);
  }, [odooClient, value]);
  useEffect(() => {
    setF(value);
    setCost(value && value.costCents > 0 ? (value.costCents / 100).toFixed(2) : '');
  }, [value]);
  if (!f) return null;
  const set = (patch: Partial<NewStockItem>) => setF((p) => (p ? { ...p, ...patch } : p));
  const whole = (v: string) => Math.max(0, Math.round(Number.parseFloat(v) || 0));
  const canSave = f.name.trim() !== '';
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onCancel}>
      <KeyboardBackdrop style={styles.backdrop}>
        <View style={styles.sheet} testID="stock-sheet">
          <View style={styles.titleRow}>
            <Text style={styles.sheetTitle}>{isNew ? 'Add an item' : 'Edit item'}</Text>
            <Pressable onPress={onCancel} style={styles.cancel} accessibilityRole="button" testID="stock-sheet-cancel">
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.fields}>
            <TextField label="Name" value={f.name} onChange={(name) => set({ name })} placeholder=".250 x 2 x 30 spring, rollers..." testID="stock-field-name" />
            {f.odooId !== undefined ? (
              <Text style={styles.meta} testID="stock-field-category">Category: {categoryName(f.category)} (from Odoo)</Text>
            ) : (
              <ChipRow options={categoriesOf([f], [...odooCategories, OTHER_CATEGORY]).map((c) => ({ label: c, value: c }))} value={categoryName(f.category)} onChange={(category) => set({ category })} scroll testID="stock-field-category" />
            )}
            <MeasureField label="On the truck" value={String(f.onHand)} onChange={(v) => set({ onHand: whole(v) })} unit="" allowFraction={false} allowDecimal={false} testID="stock-field-onhand" />
            <MeasureField label="Reorder at" hint="Order when you're down to this many." value={String(f.min)} onChange={(v) => set({ min: whole(v) })} unit="" allowFraction={false} allowDecimal={false} testID="stock-field-min" />
            <MeasureField label="Fill to" hint="How many to have after an order. 0 never orders it." value={String(f.par)} onChange={(v) => set({ par: whole(v) })} unit="" allowFraction={false} allowDecimal={false} testID="stock-field-par" />
            <TextField label="Supplier" value={f.supplier} onChange={(supplier) => set({ supplier })} placeholder="Who you buy it from" testID="stock-field-supplier" />
            {suppliers.length > 0 ? <ChipRow options={suppliers.map((s) => ({ label: s, value: s }))} value={f.supplier} onChange={(supplier) => set({ supplier })} scroll testID="stock-field-suppliers" /> : null}
            <TextField label="Part number" value={f.sku} onChange={(sku) => set({ sku })} placeholder="Optional, goes on the order" testID="stock-field-sku" />
            <TextField label="Barcode" value={f.barcode ?? ''} onChange={(barcode) => set({ barcode })} placeholder="Optional, for scanning" testID="stock-field-barcode" />
            {f.odooId ? <Text style={styles.meta}>Linked to an Odoo product</Text> : null}
            <MeasureField label="Cost each" value={cost} onChange={setCost} unit="$" allowFraction={false} testID="stock-field-cost" />
            {!isNew ? <Action label="Delete this item" onPress={onDelete} testID="stock-delete" /> : null}
          </ScrollView>
          <Pressable
            onPress={() => canSave && onSave({ ...f, costCents: cents(cost) })}
            disabled={!canSave}
            accessibilityRole="button"
            testID="stock-sheet-save"
            style={({ pressed }) => [styles.save, !canSave && styles.saveOff, pressed && styles.pressed]}
          >
            <Text style={styles.saveText}>{isNew ? 'Add item' : 'Save item'}</Text>
          </Pressable>
        </View>
      </KeyboardBackdrop>
    </Modal>
  );
}

export function SupplierSheet({ name, initial, onSave, onCancel }: { name: string | null; initial?: { phone: string; email: string }; onSave: (s: { name: string; phone: string; email: string }) => void; onCancel: () => void }) {
  const styles = useStyles();
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  useEffect(() => {
    setPhone(initial?.phone ?? '');
    setEmail(initial?.email ?? '');
  }, [name, initial]);
  if (name === null) return null;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onCancel}>
      <KeyboardBackdrop style={styles.backdrop}>
        <View style={styles.sheet} testID="supplier-sheet">
          <View style={styles.titleRow}>
            <Text style={styles.sheetTitle}>{name}</Text>
            <Pressable onPress={onCancel} style={styles.cancel} accessibilityRole="button">
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
          <TextField label="Phone for texting orders" value={phone} onChange={setPhone} placeholder="The counter or your rep" keyboard="phone-pad" testID="supplier-phone" />
          <TextField label="Email for orders" value={email} onChange={setEmail} placeholder="orders@..." keyboard="email-address" testID="supplier-email" />
          <Pressable onPress={() => onSave({ name, phone: phone.trim(), email: email.trim() })} accessibilityRole="button" testID="supplier-save" style={({ pressed }) => [styles.save, pressed && styles.pressed]}>
            <Text style={styles.saveText}>Save supplier</Text>
          </Pressable>
        </View>
      </KeyboardBackdrop>
    </Modal>
  );
}

function TextField({ label, value, onChange, placeholder, keyboard, testID }: { label: string; value: string; onChange: (v: string) => void; placeholder: string; keyboard?: 'phone-pad' | 'email-address'; testID: string }) {
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        keyboardType={keyboard ?? 'default'}
        autoCapitalize={keyboard ? 'none' : 'sentences'}
        autoCorrect={false}
        accessibilityLabel={label}
        testID={testID}
        style={styles.input}
      />
    </View>
  );
}

export function Action({ label, onPress, primary, grow, testID, accessibilityLabel }: { label: string; onPress: () => void; primary?: boolean; grow?: boolean; testID?: string; accessibilityLabel?: string }) {
  const styles = useStyles();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel} testID={testID} style={({ pressed }) => [styles.button, grow && styles.grow, primary && styles.primary, pressed && styles.pressed]}>
      {({ pressed }) => <Text style={[styles.buttonText, primary && !pressed && styles.primaryText]}>{label}</Text>}
    </Pressable>
  );
}

const useStyles = makeStyles(() => ({
  item: { padding: sp(12), gap: sp(8), borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border },
  low: { borderWidth: bw(4), borderColor: colors.caution },
  name: { fontSize: type.body, fontWeight: '800', color: colors.text },
  meta: { fontSize: fs(16), fontWeight: '600', color: colors.muted },
  unsent: { fontSize: fs(15), fontWeight: '800', color: colors.stop },
  count: { minWidth: 72, fontSize: type.big, fontWeight: '800', color: colors.text, textAlign: 'center', textAlignVertical: 'center' },
  row: { flexDirection: 'row', gap: sp(8), alignItems: 'center' },
  grow: { flex: 1 },
  button: { minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: sp(12), backgroundColor: colors.card },
  primary: { backgroundColor: colors.selected },
  primaryText: { color: colors.onSelected },
  pressed: { backgroundColor: colors.info },
  buttonText: { fontSize: type.body, fontWeight: '800', color: colors.text, textAlign: 'center' },
  backdrop: { flex: 1, backgroundColor: colors.backdrop, justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: sp(16), gap: sp(10), maxHeight: '90%' },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(12) },
  sheetTitle: { flex: 1, fontSize: type.value, fontWeight: '800', color: colors.text },
  cancel: { minHeight: touch.min, paddingHorizontal: sp(12), justifyContent: 'center' },
  cancelText: { fontSize: type.body, fontWeight: '800', color: colors.text, textDecorationLine: 'underline' },
  fields: { gap: sp(12), paddingBottom: sp(4) },
  field: { gap: sp(4) },
  label: { fontSize: type.label, fontWeight: '800', color: colors.text },
  input: { minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(14), fontSize: type.body, fontWeight: '700', color: colors.text, backgroundColor: colors.card },
  save: { minHeight: touch.bar, borderRadius: rad(12), alignItems: 'center', justifyContent: 'center', backgroundColor: colors.selected },
  saveOff: { backgroundColor: colors.muted },
  saveText: { fontSize: type.value, fontWeight: '800', color: colors.onSelected },
}));
