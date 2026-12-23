import { makeStyles } from '../lib/makeStyles';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { Action } from '../components/Buttons';
import { KeyboardBackdrop } from '../components/KeyboardBackdrop';
import { ChipOption, ChipRow, MeasureField, Segmented } from '../components/controls';
import { Business, PAY_LABEL, PAY_METHODS, payLinks, PayMethod } from '../lib/invoices';
import { QrCode } from '../components/QrCode';
import { cents, formatMoney, priceText } from '../lib/prices';
import { addText, addTyped, isText, LineKind, lineTotal, newLineId, removeLine, setPrice, setQty, Ticket, TicketLine, depositTotal, Deposit } from '../lib/ticket';
import { canMoveShown, hasSections, headings, laborAndParts, moveShown, moveToSection, orderLines, renameLine, sectionTotals } from '../lib/ticketSections';
import { colors, touch, type, bw, fs, rad, sp } from '../theme';

export const TERMS_OPTIONS: ChipOption<'on' | 'off'>[] = [
  { label: 'Off', value: 'off' },
  { label: 'On', value: 'on' },
];
const METHOD_OPTIONS: ChipOption<PayMethod>[] = PAY_METHODS.map((m) => ({ label: PAY_LABEL[m], value: m }));

/**
 * Deposits (optional, any job): the amount is typed each time. They stay on
 * the ticket until Create invoice, which records them as the invoice's first
 * payments, so Odoo gets them with the invoice.
 */
export function Deposits({ business, note, saved, deposits, total, open, setOpen, onAdd, onRemove }: { business: Business; note: string; saved: string; deposits: Deposit[]; total: number; /** The form for a new one is showing. */ open: boolean; setOpen: (open: boolean) => void; onAdd: (d: Omit<Deposit, 'id' | 'at'>) => void; onRemove: (id: string) => void }) {
  const styles = useStyles();
  const [method, setMethod] = useState<PayMethod>('cash');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const taken = depositTotal({ deposits });
  const amountCents = cents(amount);
  // Cash App, Venmo and Zelle: the same QR codes and handles as the invoice's Scan to pay.
  const link = method === 'cash' || method === 'check' ? undefined : payLinks(business, amountCents, note).find((l) => l.method === method);
  return (
    <View style={styles.refBox} testID="ticket-deposits">
      {deposits.map((d) => (
        <View key={d.id} style={styles.totalRow} testID={`ticket-deposit-${d.id}`}>
          <Text style={styles.totalLabel}>
            Deposit, {PAY_LABEL[d.method]}
            {d.reference ? ` (${d.method === 'check' ? '#' : ''}${d.reference})` : ''}
          </Text>
          <View style={styles.controls}>
            <Text style={styles.totalValue}>{formatMoney(d.amount)}</Text>
            <Pressable onPress={() => onRemove(d.id)} accessibilityRole="button" accessibilityLabel="Remove deposit" testID={`ticket-deposit-remove-${d.id}`} style={({ pressed }) => [styles.small, pressed && styles.pressed]}>
              <Text style={styles.smallText}>✕</Text>
            </Pressable>
          </View>
        </View>
      ))}
      {taken > 0 ? (
        <Text style={styles.meta} testID="ticket-deposit-due">
          {formatMoney(taken)} taken as a deposit. {formatMoney(Math.max(0, total - taken))} due when the work is done. {saved}
        </Text>
      ) : null}
      {open ? (
        <>
          <ChipRow options={METHOD_OPTIONS} value={method} onChange={setMethod} scroll testID="ticket-deposit-method" />
          <MeasureField label="Deposit" value={amount} onChange={setAmount} unit="dollars" allowFraction={false} testID="ticket-deposit-amount" />
          {method !== 'cash' && method !== 'check' ? (
            link?.url ? (
              <View style={styles.qrBox} testID="ticket-deposit-qr">
                <QrCode value={link.url} size={240} testID={`ticket-deposit-qr-${link.method}`} />
                <Text style={styles.qrLabel}>
                  {link.label} {link.handle}
                  {amountCents > 0 ? `, ${formatMoney(amountCents)}` : ''}
                </Text>
                <Text style={styles.meta}>{amountCents > 0 ? `The customer points their phone camera at this. ${link.label} opens with the amount filled in.` : `Enter the deposit to put the amount in the code.`}</Text>
              </View>
            ) : link ? (
              <Text style={styles.qrLabel} testID={`ticket-deposit-pay-${link.method}`}>
                {link.label}: send to {link.handle}
              </Text>
            ) : (
              <View style={styles.refBox} testID="ticket-deposit-no-handle">
                <Text style={styles.meta}>Add your {PAY_LABEL[method]} under Your business to show it here.</Text>
                <Action label="Your business" onPress={() => router.push('/business')} testID="ticket-deposit-set-business" />
              </View>
            )
          ) : null}
          {method !== 'cash' ? (
            <TextInput
              value={reference}
              onChangeText={setReference}
              placeholder={method === 'check' ? 'Check number (optional)' : 'Note (optional)'}
              placeholderTextColor={colors.muted}
              keyboardType={method === 'check' ? 'number-pad' : 'default'}
              accessibilityLabel={method === 'check' ? 'Check number' : 'Deposit note'}
              testID="ticket-deposit-reference"
              style={styles.input}
            />
          ) : null}
          {total > 0 && amountCents + taken > total ? (
            <Text style={styles.error} testID="ticket-deposit-over">
              That's more than the ticket's {formatMoney(total)} total. Odoo would show the extra as an overpayment.
            </Text>
          ) : null}
          <Action
            label={amountCents > 0 ? `Take ${formatMoney(amountCents)} by ${PAY_LABEL[method]}` : 'Enter the deposit'}
            primary
            disabled={amountCents <= 0}
            onPress={() => {
              if (amountCents <= 0) return;
              onAdd({ method, amount: amountCents, reference: method === 'cash' ? '' : reference });
              setAmount('');
              setReference('');
              setOpen(false);
            }}
            testID="ticket-deposit-save"
          />
          <Action label="Cancel" onPress={() => setOpen(false)} testID="ticket-deposit-cancel" />
        </>
      ) : null}
    </View>
  );
}

/** The customer reference Odoo shows on the sales order and the invoice. */
export function CustomerRef({ value, placeholder, onChange }: { value: string; placeholder: string; onChange: (v: string) => void }) {
  const styles = useStyles();
  return (
    <View style={styles.refBox}>
      <Text style={styles.label}>Customer reference</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        autoCorrect={false}
        accessibilityLabel="Customer reference"
        testID="ticket-ref"
        style={styles.input}
      />
      <Text style={styles.meta}>On the sales order and the invoice in Odoo. Optional.</Text>
    </View>
  );
}

/** What the truck says about a part on the ticket: "on truck", or a warning. */
export interface TruckNote {
  text: string;
  bad?: boolean;
}

/** One line of the ticket, short: tap it to change it. */
function LineRow({ line, locked, truck, onPress }: { line: TicketLine; locked: boolean; truck?: TruckNote; onPress: () => void }) {
  const styles = useStyles();
  if (isText(line)) {
    return (
      <Pressable onPress={onPress} disabled={locked} accessibilityRole="button" accessibilityHint="Moves or removes this note" testID={`ticket-text-${line.id}`} style={({ pressed }) => [styles.line, pressed && styles.pressed]}>
        <Text style={[styles.meta, styles.grow]}>{`Note: ${line.name}`}</Text>
      </Pressable>
    );
  }
  return (
    <Pressable onPress={onPress} disabled={locked} accessibilityRole="button" accessibilityHint="Changes the count or price, moves or removes it" testID={`ticket-line-${line.id}`} style={({ pressed }) => [styles.line, pressed && styles.pressed]}>
      <View style={styles.grow}>
        <Text style={styles.name}>{line.name}</Text>
        <Text style={styles.meta}>
          {line.qty} × {formatMoney(line.unitCents)}
          {truck ? <Text style={[styles.meta, truck.bad && styles.bad]}>{` · ${truck.text}`}</Text> : null}
        </Text>
      </View>
      <Text style={styles.amount}>{formatMoney(lineTotal(line))}</Text>
    </Pressable>
  );
}

/** The panel for one line: its count, price, place on the ticket, or off it. Changes show on the ticket right away. */
function LineSheet({ line, ticket, onChange, onClose }: { line: TicketLine; ticket: Ticket; onChange: (fn: (t: Ticket) => Ticket) => void; onClose: () => void }) {
  const styles = useStyles();
  const [price, setPriceText] = useState(priceText(line.unitCents));
  const [moving, setMoving] = useState(false);
  useEffect(() => setPriceText(priceText(line.unitCents)), [line.unitCents]);
  const text = isText(line);
  const savePrice = () => {
    if (!text && cents(price) !== line.unitCents) onChange((t) => setPrice(t, line.id, cents(price)));
  };
  const close = () => {
    savePrice();
    onClose();
  };
  const go = (fn: (t: Ticket) => Ticket) => {
    savePrice();
    onChange(fn);
  };
  const heads = headings(ticket.lines);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={close}>
      <KeyboardBackdrop style={styles.backdrop}>
        <View style={styles.sheet} testID="ticket-line-sheet">
          <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
            <Text style={styles.sheetTitle} accessibilityRole="header">{line.name}</Text>
            {!text ? (
              <>
                <View style={styles.sheetRow}>
                  <Text style={styles.label}>Quantity</Text>
                  <View style={styles.controls}>
                    <Small label="−" onPress={() => go((t) => setQty(t, line.id, line.qty - 1))} disabled={line.qty <= 1} testID={`ticket-less-${line.id}`} hint="One fewer" />
                    <Text style={styles.qty} testID={`ticket-qty-${line.id}`}>{line.qty}</Text>
                    <Small label="+" onPress={() => go((t) => setQty(t, line.id, line.qty + 1))} testID={`ticket-more-${line.id}`} hint="One more" />
                  </View>
                </View>
                <View style={styles.sheetRow}>
                  <Text style={styles.label}>Price each, $</Text>
                  <TextInput value={price} onChangeText={setPriceText} onEndEditing={savePrice} onSubmitEditing={savePrice} selectTextOnFocus keyboardType="decimal-pad" accessibilityLabel={`Price each for ${line.name}`} testID={`ticket-price-${line.id}`} style={styles.price} />
                </View>
                <View style={styles.sheetRow}>
                  <Text style={styles.label}>Line total</Text>
                  <Text style={styles.amount}>{formatMoney(lineTotal({ ...line, unitCents: Math.max(0, cents(price)) }))}</Text>
                </View>
              </>
            ) : null}
            <View style={styles.sheetRow}>
              <Action label="Move" grow onPress={() => setMoving((m) => !m)} testID={`ticket-move-${line.id}`} />
              <Action label="Remove" grow onPress={() => { onChange((t) => removeLine(t, line.id)); onClose(); }} testID={`ticket-remove-${line.id}`} />
            </View>
            {moving ? (
              <View style={styles.menu} testID={`ticket-menu-${line.id}`}>
                <Small label="Move up" onPress={() => go((t) => moveShown(t, line.id, -1))} testID={`ticket-up-${line.id}`} disabled={!canMoveShown(ticket, line.id, -1)} />
                <Small label="Move down" onPress={() => go((t) => moveShown(t, line.id, 1))} testID={`ticket-down-${line.id}`} disabled={!canMoveShown(ticket, line.id, 1)} />
                {heads.length > 0 ? <Small label="To the top, outside the sections" onPress={() => go((t) => moveToSection(t, line.id, null))} testID={`ticket-to-none-${line.id}`} /> : null}
                {heads.map((h) => (
                  <Small key={h.id} label={`To ${h.name}`} onPress={() => go((t) => moveToSection(t, line.id, h.id))} testID={`ticket-to-${line.id}-${h.id}`} />
                ))}
              </View>
            ) : null}
            <Action label="Done" primary onPress={close} testID="ticket-line-done" />
          </ScrollView>
        </View>
      </KeyboardBackdrop>
    </Modal>
  );
}

/** Types a note for the customer, or a section heading. */
export function TextForm({ kind, onAdd, onClose }: { kind: 'note' | 'section'; onAdd: (text: string) => void; onClose: () => void }) {
  const styles = useStyles();
  const [text, setText] = useState('');
  const note = kind === 'note';
  return (
    <View style={styles.card} testID="ticket-text-form">
      <TextInput value={text} onChangeText={setText} placeholder={note ? 'Note for the customer' : 'Section heading'} placeholderTextColor={colors.muted} multiline={note} accessibilityLabel={note ? 'Note' : 'Section heading'} testID="ticket-text-input" style={styles.input} />
      <Action label={note ? 'Add note' : 'Add section'} primary disabled={!text.trim()} onPress={() => { onAdd(text); onClose(); }} testID="ticket-text-add" />
      <Action label="Cancel" onPress={onClose} testID="ticket-text-cancel" />
    </View>
  );
}

/**
 * The ticket's lines in cards: Labor and Parts, or one card for each section heading when the ticket has them (the
 * way the quotation in Odoo reads). Each line is short; tapping it opens its panel.
 */
export function TicketList({ ticket, frozen, jobId, now, truck, onChange }: { ticket: Ticket; frozen: boolean; jobId: string; now: () => number; truck: (l: TicketLine) => TruckNote | undefined; onChange: (fn: (t: Ticket) => Ticket) => void }) {
  const styles = useStyles();
  const lines = orderLines(ticket.lines);
  const [open, setOpen] = useState<string | null>(null);
  // The section whose "+ Add" or "⋮" choices are showing.
  const [menu, setMenu] = useState<{ id: string; what: 'add' | 'more' | 'note' } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  const totals = sectionTotals(lines);
  const editing = frozen ? undefined : lines.find((l) => l.id === open);
  const toggle = (id: string, what: 'add' | 'more') => setMenu((m) => (m?.id === id && m.what === what ? null : { id, what }));
  const go = (fn: (t: Ticket) => Ticket) => {
    onChange(fn);
    setMenu(null);
  };
  const addPicked = (kind: LineKind, at?: string) => {
    setMenu(null);
    router.push({ pathname: '/ticket-add', params: { id: jobId, kind, ...(at ? { section: at } : {}) } });
  };
  const rows = (list: TicketLine[]) => list.map((l) => <LineRow key={l.id} line={l} locked={frozen || !!l.planFee} truck={truck(l)} onPress={() => setOpen(l.id)} />);
  const card = (name: string, list: TicketLine[], kind: LineKind, testID: string) => (
    <View style={styles.group}>
      <View style={styles.groupHead}>
        <Text style={styles.groupName}>{name.toUpperCase()}</Text>
        {!frozen ? <AddLink label={`Add ${name.toLowerCase()}`} onPress={() => addPicked(kind)} testID={testID} /> : null}
      </View>
      {rows(list)}
    </View>
  );
  const section = (h: TicketLine, list: TicketLine[]) => (
    <View key={h.id} style={styles.group} testID={`ticket-text-${h.id}`}>
      {renaming?.id === h.id ? (
        <View style={styles.inGroup}>
          <TextInput value={renaming.text} onChangeText={(v) => setRenaming({ id: h.id, text: v })} accessibilityLabel="Section heading" testID={`ticket-rename-input-${h.id}`} style={styles.input} />
          <View style={styles.controls}>
            <Small label="Save" onPress={() => { const r = renaming; setRenaming(null); onChange((t) => renameLine(t, r.id, r.text)); }} testID={`ticket-rename-save-${h.id}`} />
            <Small label="Cancel" onPress={() => setRenaming(null)} testID={`ticket-rename-cancel-${h.id}`} />
          </View>
        </View>
      ) : (
        <View style={styles.groupHead}>
          <Text style={styles.groupName}>{h.name}</Text>
          <Text style={styles.meta} testID={`ticket-section-total-${h.id}`}>{formatMoney(totals.get(h.id) ?? 0)}</Text>
          {!frozen ? (
            <>
              <AddLink label={`Add to ${h.name}`} onPress={() => toggle(h.id, 'add')} testID={`ticket-add-here-${h.id}`} />
              <Pressable onPress={() => toggle(h.id, 'more')} accessibilityRole="button" accessibilityLabel={`Rename, move or delete ${h.name}`} testID={`ticket-more-menu-${h.id}`} style={styles.add}>
                <Text style={styles.addText}>⋮</Text>
              </Pressable>
            </>
          ) : null}
        </View>
      )}
      {!frozen && menu?.id === h.id ? (
        <View style={styles.inGroup}>
          {menu.what === 'add' ? (
            <>
              <Small label="Labor" onPress={() => addPicked('service', h.id)} testID={`ticket-here-service-${h.id}`} />
              <Small label="Parts" onPress={() => addPicked('material', h.id)} testID={`ticket-here-material-${h.id}`} />
              <Small label="Note" onPress={() => setMenu({ id: h.id, what: 'note' })} testID={`ticket-here-note-${h.id}`} />
              <TypedLine prefix={`ticket-here-typed-${h.id}`} onAdd={(x) => go((t) => addTyped(t, x, newLineId(now()), h.id))} />
            </>
          ) : menu.what === 'note' ? (
            <TextForm kind="note" onAdd={(text) => onChange((t) => addText(t, 'note', text, newLineId(now()), h.id))} onClose={() => setMenu(null)} />
          ) : (
            <>
              <Small label="Move up" onPress={() => go((t) => moveShown(t, h.id, -1))} testID={`ticket-up-${h.id}`} disabled={!canMoveShown(ticket, h.id, -1)} />
              <Small label="Move down" onPress={() => go((t) => moveShown(t, h.id, 1))} testID={`ticket-down-${h.id}`} disabled={!canMoveShown(ticket, h.id, 1)} />
              <Small label="Rename" onPress={() => { setRenaming({ id: h.id, text: h.name }); setMenu(null); }} testID={`ticket-rename-${h.id}`} />
              <Small label="Delete heading" onPress={() => go((t) => removeLine(t, h.id))} testID={`ticket-text-remove-${h.id}`} hint="Keeps its lines, which fall into the section above" />
            </>
          )}
        </View>
      ) : null}
      {rows(list)}
    </View>
  );
  const body = () => {
    if (!hasSections(lines)) {
      const { labor, parts } = laborAndParts(lines);
      return (
        <>
          {card('Labor', labor, 'service', 'ticket-add-service')}
          {card('Parts', parts, 'material', 'ticket-add-material')}
        </>
      );
    }
    const first = lines.findIndex((l) => l.kind === 'section');
    const fee = lines.filter((l) => l.planFee);
    return (
      <>
        {first > 0 ? <View style={styles.group}>{rows(lines.slice(0, first))}</View> : null}
        {headings(lines).map((h) => {
          const from = lines.indexOf(h) + 1;
          const next = lines.findIndex((l, i) => i >= from && (l.kind === 'section' || !!l.planFee));
          return section(h, lines.slice(from, next < 0 ? undefined : next));
        })}
        {fee.length > 0 ? <View style={styles.group}>{rows(fee)}</View> : null}
      </>
    );
  };
  return (
    <>
      {body()}
      {editing ? <LineSheet key={editing.id} line={editing} ticket={ticket} onChange={onChange} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function AddLink({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) {
  const styles = useStyles();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={testID} style={({ pressed }) => [styles.add, pressed && styles.pressed]}>
      <Text style={styles.addText}>+ Add</Text>
    </Pressable>
  );
}

export function TypedLine({ onAdd, prefix = 'ticket-typed', startOpen = false, onClose }: { onAdd: (l: { name: string; unitCents: number; kind: LineKind }) => void; prefix?: string; startOpen?: boolean; onClose?: () => void }) {
  const styles = useStyles();
  const [open, setOpen] = useState(startOpen);
  const [name, setName] = useState('');
  const [price, setPriceText] = useState('');
  const [kind, setKind] = useState<LineKind>('service');
  if (!open) return <Action label="Type a line by hand" onPress={() => setOpen(true)} testID={`${prefix}-open`} />;
  return (
    <View style={styles.card} testID={prefix}>
      <Segmented
        options={[
          { value: 'service', label: 'Labor' },
          { value: 'material', label: 'Part' },
        ]}
        value={kind}
        onChange={setKind}
      />
      <TextInput value={name} onChangeText={setName} placeholder="What it is" placeholderTextColor={colors.muted} accessibilityLabel="Line name" testID={`${prefix}-name`} style={styles.input} />
      <TextInput value={price} onChangeText={setPriceText} placeholder="Price $" placeholderTextColor={colors.muted} keyboardType="decimal-pad" accessibilityLabel="Line price" testID={`${prefix}-price`} style={styles.input} />
      <Action
        label="Add line"
        primary
        disabled={!name.trim()}
        onPress={() => {
          onAdd({ name, unitCents: cents(price), kind });
          setName('');
          setPriceText('');
          setOpen(false);
          onClose?.();
        }}
        testID={`${prefix}-add`}
      />
    </View>
  );
}

function Small({ label, onPress, testID, hint, disabled }: { label: string; onPress: () => void; testID: string; hint?: string; disabled?: boolean }) {
  const styles = useStyles();
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} accessibilityHint={hint} testID={testID} style={({ pressed }) => [styles.small, pressed && styles.pressed, disabled && styles.off]}>
      <Text style={styles.smallText}>{label}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles(() => ({
  meta: { fontSize: fs(15), fontWeight: '600', color: colors.muted },
  refBox: { gap: sp(6) },
  qrBox: { alignItems: 'center', gap: sp(10), padding: sp(12), borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.border, backgroundColor: colors.card },
  qrLabel: { fontSize: type.value, fontWeight: '800', color: colors.text, textAlign: 'center' },
  label: { fontSize: type.body, fontWeight: '800', color: colors.text },
  error: { fontSize: type.body, fontWeight: '800', color: colors.stop },
  card: { backgroundColor: colors.card, borderRadius: rad(12), padding: sp(12), gap: sp(8) },
  name: { flex: 1, fontSize: type.body, fontWeight: '800', color: colors.text },
  amount: { fontSize: type.body, fontWeight: '800', color: colors.text },
  controls: { flexDirection: 'row', alignItems: 'center', gap: sp(6), flexWrap: 'wrap' },
  qty: { minWidth: 28, textAlign: 'center', fontSize: type.value, fontWeight: '800', color: colors.text },
  price: { minWidth: 90, minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(10), fontSize: type.body, fontWeight: '800', color: colors.text, backgroundColor: colors.card },
  input: { minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(14), fontSize: type.body, fontWeight: '700', color: colors.text, backgroundColor: colors.card },
  small: { minWidth: touch.min, minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: sp(10), backgroundColor: colors.card },
  smallText: { fontSize: type.body, fontWeight: '800', color: colors.text },
  pressed: { backgroundColor: colors.info },
  off: { opacity: 0.4 },
  group: { borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.line, backgroundColor: colors.card, overflow: 'hidden' },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: sp(8), paddingLeft: sp(14), minHeight: touch.min },
  groupName: { flex: 1, fontSize: fs(15), fontWeight: '800', letterSpacing: 0.5, color: colors.muted },
  add: { minHeight: touch.min, justifyContent: 'center', paddingHorizontal: sp(14) },
  addText: { fontSize: type.body, fontWeight: '800', color: colors.selected },
  inGroup: { paddingHorizontal: sp(14), paddingBottom: sp(10), gap: sp(6) },
  line: { flexDirection: 'row', alignItems: 'center', gap: sp(10), minHeight: touch.min, paddingHorizontal: sp(14), paddingVertical: sp(10), borderTopWidth: 1, borderTopColor: colors.line },
  grow: { flex: 1, gap: sp(2) },
  bad: { color: colors.stop },
  backdrop: { flex: 1, backgroundColor: colors.backdrop, justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '90%' },
  sheetBody: { padding: sp(16), paddingBottom: sp(28), gap: sp(12) },
  sheetTitle: { fontSize: type.value, fontWeight: '800', color: colors.text },
  sheetRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(12) },
  menu: { gap: sp(6), paddingVertical: sp(6) },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between' },
  totalLabel: { fontSize: type.body, fontWeight: '700', color: colors.text },
  totalValue: { fontSize: type.body, fontWeight: '800', color: colors.text },
  big: { fontSize: type.value, fontWeight: '800' },
}));
