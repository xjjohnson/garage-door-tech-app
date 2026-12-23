import { makeStyles } from '../lib/makeStyles';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { Action } from '../components/Buttons';
import { ChipOption, ChipRow, MeasureField, SectionTitle, Segmented } from '../components/controls';
import { Business, PAY_LABEL, PAY_METHODS, payLinks, PayMethod } from '../lib/invoices';
import { QrCode } from '../components/QrCode';
import { cents, formatMoney, priceText } from '../lib/prices';
import { addText, addTyped, isText, LineKind, lineTotal, newLineId, removeLine, setPrice, setQty, Ticket, TicketLine, depositTotal, Deposit } from '../lib/ticket';
import { canMove, groupIntoLaborAndParts, hasSections, headings, moveLine, moveToSection, orderLines, renameLine, sectionTotals } from '../lib/ticketSections';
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
export function Deposits({ business, note, saved, deposits, total, onAdd, onRemove }: { business: Business; note: string; saved: string; deposits: Deposit[]; total: number; onAdd: (d: Omit<Deposit, 'id' | 'at'>) => void; onRemove: (id: string) => void }) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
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
      ) : (
        <Action label={taken > 0 ? 'Take another deposit' : 'Take a deposit'} onPress={() => setOpen(true)} testID="ticket-deposit" />
      )}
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

function LineRow({ line, locked, onQty, onPrice, onRemove, onMenu }: { line: TicketLine; locked: boolean; onQty: (q: number) => void; onPrice: (c: number) => void; onRemove: () => void; onMenu?: () => void }) {
  const styles = useStyles();
  const [price, setPriceText] = useState(priceText(line.unitCents));
  useEffect(() => setPriceText(priceText(line.unitCents)), [line.unitCents]);
  return (
    <View style={styles.line} testID={`ticket-line-${line.id}`}>
      <View style={styles.lineTop}>
        <Text style={styles.name}>{line.name}</Text>
        <Text style={styles.chip} testID={`ticket-kind-${line.id}`}>{line.kind === 'material' ? 'Part' : 'Labor'}</Text>
        <Text style={styles.amount}>{formatMoney(lineTotal(line))}</Text>
      </View>
      {locked ? (
        <Text style={styles.meta}>
          {line.qty} × {formatMoney(line.unitCents)}
        </Text>
      ) : (
        <View style={styles.controls}>
          <Small label="−" onPress={() => onQty(line.qty - 1)} testID={`ticket-less-${line.id}`} hint={line.qty <= 1 ? 'Takes it off' : 'One fewer'} />
          <Text style={styles.qty} testID={`ticket-qty-${line.id}`}>
            {line.qty}
          </Text>
          <Small label="+" onPress={() => onQty(line.qty + 1)} testID={`ticket-more-${line.id}`} hint="One more" />
          <Text style={styles.each}>× $</Text>
          <TextInput
            value={price}
            onChangeText={setPriceText}
            onEndEditing={() => onPrice(cents(price))}
            onSubmitEditing={() => onPrice(cents(price))}
            keyboardType="decimal-pad"
            accessibilityLabel={`Price each for ${line.name}`}
            testID={`ticket-price-${line.id}`}
            style={styles.price}
          />
          <Small label="Remove" onPress={onRemove} testID={`ticket-remove-${line.id}`} />
          {onMenu ? <Small label="⋮" onPress={onMenu} testID={`ticket-more-menu-${line.id}`} hint="Move this line" /> : null}
        </View>
      )}
    </View>
  );
}

/**
 * The ticket's lines as one ordered list, the way the quotation in Odoo reads: section heading bands with their
 * lines under them, notes among the lines. Lines move with buttons (up, down, to a section), not by dragging.
 */
export function TicketList({ ticket, frozen, jobId, now, onChange }: { ticket: Ticket; frozen: boolean; jobId: string; now: () => number; onChange: (fn: (t: Ticket) => Ticket) => void }) {
  const styles = useStyles();
  const lines = orderLines(ticket.lines);
  const [menu, setMenu] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ kind: 'note' | 'section'; at?: string } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  const [text, setText] = useState('');
  const totals = sectionTotals(lines);
  const sections = hasSections(lines);
  const heads = headings(lines);
  const done = () => {
    setMenu(null);
    setPicking(null);
  };
  const go = (fn: (t: Ticket) => Ticket) => {
    onChange(fn);
    done();
  };
  const addPicked = (kind: LineKind, at?: string) => {
    done();
    router.push({ pathname: '/ticket-add', params: { id: jobId, kind, ...(at ? { section: at } : {}) } });
  };
  const moveMenu = (l: TicketLine) => (
    <View style={styles.menu} testID={`ticket-menu-${l.id}`}>
      <Small label="Move up" onPress={() => go((t) => moveLine(t, l.id, -1))} testID={`ticket-up-${l.id}`} disabled={!canMove(ticket, l.id, -1)} />
      <Small label="Move down" onPress={() => go((t) => moveLine(t, l.id, 1))} testID={`ticket-down-${l.id}`} disabled={!canMove(ticket, l.id, 1)} />
      {l.kind !== 'section' && sections ? <Small label="Move to section..." onPress={() => setPicking(picking === l.id ? null : l.id)} testID={`ticket-to-${l.id}`} /> : null}
      {picking === l.id ? (
        <View style={styles.menu}>
          <Small label="No section" onPress={() => go((t) => moveToSection(t, l.id, null))} testID={`ticket-to-none-${l.id}`} />
          {heads.map((h) => (
            <Small key={h.id} label={h.name} onPress={() => go((t) => moveToSection(t, l.id, h.id))} testID={`ticket-to-${l.id}-${h.id}`} />
          ))}
        </View>
      ) : null}
      {l.kind === 'section' ? (
        <>
          <Small label="Rename" onPress={() => { setRenaming({ id: l.id, text: l.name }); done(); }} testID={`ticket-rename-${l.id}`} />
          <Small label="Delete heading" onPress={() => go((t) => ({ ...t, lines: t.lines.filter((x) => x.id !== l.id) }))} testID={`ticket-text-remove-${l.id}`} hint="Keeps its lines, which fall into the section above" />
        </>
      ) : l.kind === 'note' ? (
        <Small label="Remove" onPress={() => go((t) => removeLine(t, l.id))} testID={`ticket-text-remove-${l.id}`} />
      ) : null}
    </View>
  );
  const addForm = (at?: string) =>
    adding && adding.at === at ? (
      <View style={styles.card} testID="ticket-text-form">
        <TextInput value={text} onChangeText={setText} placeholder={adding.kind === 'note' ? 'Note for the customer' : 'Section heading'} placeholderTextColor={colors.muted} multiline={adding.kind === 'note'} accessibilityLabel={adding.kind === 'note' ? 'Note' : 'Section heading'} testID="ticket-text-input" style={styles.input} />
        <Action
          label={adding.kind === 'note' ? 'Add note' : 'Add section'}
          primary
          disabled={!text.trim()}
          onPress={() => {
            const kind = adding.kind;
            const id = newLineId(now());
            onChange((t) => addText(t, kind, text, id, at));
            setText('');
            setAdding(null);
          }}
          testID="ticket-text-add"
        />
        <Action label="Cancel" onPress={() => { setText(''); setAdding(null); }} testID="ticket-text-cancel" />
      </View>
    ) : null;
  const priced = lines.some((l) => !isText(l) && !l.planFee);
  return (
    <>
      <SectionTitle>Ticket</SectionTitle>
      {lines.map((l) =>
        l.kind === 'section' ? (
          <View key={l.id} style={styles.band} testID={`ticket-text-${l.id}`}>
            {renaming?.id === l.id ? (
              <>
                <TextInput value={renaming.text} onChangeText={(v) => setRenaming({ id: l.id, text: v })} accessibilityLabel="Section heading" testID={`ticket-rename-input-${l.id}`} style={styles.input} />
                <View style={styles.controls}>
                  <Small label="Save" onPress={() => { const r = renaming; setRenaming(null); onChange((t) => renameLine(t, r.id, r.text)); }} testID={`ticket-rename-save-${l.id}`} />
                  <Small label="Cancel" onPress={() => setRenaming(null)} testID={`ticket-rename-cancel-${l.id}`} />
                </View>
              </>
            ) : (
              <View style={styles.lineTop}>
                <Text style={styles.bandName}>{l.name}</Text>
                <Text style={styles.amount} testID={`ticket-section-total-${l.id}`}>{formatMoney(totals.get(l.id) ?? 0)}</Text>
              </View>
            )}
            {!frozen && renaming?.id !== l.id ? (
              <View style={styles.controls}>
                <Small label="+ Add here" onPress={() => setPicking(picking === `add:${l.id}` ? null : `add:${l.id}`)} testID={`ticket-add-here-${l.id}`} />
                <Small label="⋮" onPress={() => setMenu(menu === l.id ? null : l.id)} testID={`ticket-more-menu-${l.id}`} hint="Rename, move or delete this heading" />
              </View>
            ) : null}
            {picking === `add:${l.id}` ? (
              <View style={styles.menu}>
                <Small label="Service" onPress={() => addPicked('service', l.id)} testID={`ticket-here-service-${l.id}`} />
                <Small label="Material" onPress={() => addPicked('material', l.id)} testID={`ticket-here-material-${l.id}`} />
                <Small label="Note" onPress={() => { done(); setAdding({ kind: 'note', at: l.id }); }} testID={`ticket-here-note-${l.id}`} />
                <TypedLine prefix={`ticket-here-typed-${l.id}`} onAdd={(x) => go((t) => addTyped(t, x, newLineId(now()), l.id))} />
              </View>
            ) : null}
            {menu === l.id ? moveMenu(l) : null}
            {addForm(l.id)}
          </View>
        ) : l.kind === 'note' ? (
          <View key={l.id} style={styles.line} testID={`ticket-text-${l.id}`}>
            <Text style={styles.meta}>{`Note: ${l.name}`}</Text>
            {!frozen ? <Small label="⋮" onPress={() => setMenu(menu === l.id ? null : l.id)} testID={`ticket-more-menu-${l.id}`} hint="Move or remove this note" /> : null}
            {menu === l.id ? moveMenu(l) : null}
          </View>
        ) : (
          <View key={l.id}>
            <LineRow line={l} locked={frozen || !!l.planFee} onQty={(q) => onChange((t) => setQty(t, l.id, q))} onPrice={(c) => onChange((t) => setPrice(t, l.id, c))} onRemove={() => onChange((t) => removeLine(t, l.id))} onMenu={frozen || l.planFee ? undefined : () => setMenu(menu === l.id ? null : l.id)} />
            {menu === l.id ? moveMenu(l) : null}
          </View>
        ),
      )}
      {addForm(undefined)}
      {!frozen ? (
        <>
          <Action label="+ Add a service" onPress={() => addPicked('service')} testID="ticket-add-service" />
          <Action label="+ Add a material" onPress={() => addPicked('material')} testID="ticket-add-material" />
          {!adding ? (
            <>
              <Action label="+ Add a note" onPress={() => setAdding({ kind: 'note' })} testID="ticket-add-note" />
              <Action label="+ Add a section" onPress={() => setAdding({ kind: 'section' })} testID="ticket-add-section" />
            </>
          ) : null}
          {!sections && priced ? <Action label="Group into Labor and Parts" onPress={() => onChange((t) => groupIntoLaborAndParts(t, () => newLineId(now(), Math.random)))} testID="ticket-group" /> : null}
          <TypedLine onAdd={(l) => onChange((t) => addTyped(t, l, newLineId(now())))} />
        </>
      ) : null}
    </>
  );
}

function TypedLine({ onAdd, prefix = 'ticket-typed' }: { onAdd: (l: { name: string; unitCents: number; kind: LineKind }) => void; prefix?: string }) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [price, setPriceText] = useState('');
  const [kind, setKind] = useState<LineKind>('service');
  if (!open) return <Action label="Type a line by hand" onPress={() => setOpen(true)} testID={`${prefix}-open`} />;
  return (
    <View style={styles.card} testID={prefix}>
      <Segmented
        options={[
          { value: 'service', label: 'Service' },
          { value: 'material', label: 'Material' },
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
        }}
        testID={`${prefix}-add`}
      />
    </View>
  );
}

export function Row({ label, value, big, testID }: { label: string; value: string; big?: boolean; testID?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.totalRow}>
      <Text style={[styles.totalLabel, big && styles.big]}>{label}</Text>
      <Text style={[styles.totalValue, big && styles.big]} testID={testID}>
        {value}
      </Text>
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
  line: { gap: sp(6), paddingVertical: sp(8), borderBottomWidth: 1, borderBottomColor: colors.line },
  lineTop: { flexDirection: 'row', gap: sp(8), alignItems: 'flex-start' },
  name: { flex: 1, fontSize: type.body, fontWeight: '800', color: colors.text },
  amount: { fontSize: type.body, fontWeight: '800', color: colors.text },
  controls: { flexDirection: 'row', alignItems: 'center', gap: sp(6), flexWrap: 'wrap' },
  qty: { minWidth: 28, textAlign: 'center', fontSize: type.value, fontWeight: '800', color: colors.text },
  each: { fontSize: type.body, fontWeight: '800', color: colors.text },
  price: { minWidth: 90, minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(10), fontSize: type.body, fontWeight: '800', color: colors.text, backgroundColor: colors.card },
  input: { minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(14), fontSize: type.body, fontWeight: '700', color: colors.text, backgroundColor: colors.card },
  small: { minWidth: touch.min, minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: sp(10), backgroundColor: colors.card },
  smallText: { fontSize: type.body, fontWeight: '800', color: colors.text },
  pressed: { backgroundColor: colors.info },
  off: { opacity: 0.4 },
  menu: { gap: sp(6), paddingVertical: sp(6) },
  band: { gap: sp(6), paddingVertical: sp(10), paddingHorizontal: sp(12), borderRadius: rad(12), backgroundColor: colors.card, borderWidth: bw(1.5), borderColor: colors.border },
  bandName: { flex: 1, fontSize: type.value, fontWeight: '800', color: colors.text },
  chip: { fontSize: fs(13), fontWeight: '800', color: colors.muted },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between' },
  totalLabel: { fontSize: type.body, fontWeight: '700', color: colors.text },
  totalValue: { fontSize: type.body, fontWeight: '800', color: colors.text },
  big: { fontSize: type.value, fontWeight: '800' },
}));
