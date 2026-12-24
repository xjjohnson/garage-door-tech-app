import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from './AppText';
import { Pill } from './Buttons';
import { ChipRow } from './controls';
import { KeyboardBackdrop } from './KeyboardBackdrop';
import { needsSerial } from '../lib/odooSerials';
import { createProduct, readProducts, searchProducts, StockProduct } from '../lib/odooStock';
import { itemPhoto, PriceBook } from '../lib/priceBook';
import { findByCode, openPurchases, StockItem } from '../lib/stock';
import { boughtParts, partsToOrder, PartToOrder, ticketParts, unaccountedParts } from '../lib/ticket';
import { useJobs } from '../lib/useJobs';
import { useOdoo } from '../lib/useOdoo';
import { usePriceBook } from '../lib/usePriceBook';
import { useStock } from '../lib/useStock';
import { useTruckSync } from '../lib/useTruckSync';
import { PriceBookScreen } from '../screens/PriceBookScreen';
import { colors, radius, touch, type, bw, fs, rad, sp } from '../theme';
import { BarcodeScanner } from './BarcodeScanner';
import { ProductPhoto, usePhoto } from './ProductPhoto';
import { makeStyles } from '../lib/makeStyles';

/**
 * On the job hub: parts used on this job. Each one comes off the truck count
 * (and so off the truck in Odoo, which syncs a few seconds later). Scan the
 * box, or pick from the truck list. A part that isn't on the truck is ordered
 * from the supplier in Odoo, always a pickup, as a draft for the buyer, and goes on the
 * job once the warehouse has it and the tech picks it up.
 */
export function JobParts({ jobId }: { jobId: string }) {
  const styles = useStyles();
  const { items, used, purchases, suppliers, takeParts, undoUse, orderForJob, jobOrderState, claimOrder } = useStock();
  const { client } = useOdoo();
  const { jobs, setTicket } = useJobs();
  const [scanning, setScanning] = useState(false);
  const [picking, setPicking] = useState(false);
  const [ordering, setOrdering] = useState<{ part?: PartToOrder; q?: string } | false>(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useTruckSync();
  const [where, setWhere] = useState<Record<string, 'buyer' | 'ordered' | 'ready' | 'gone'>>({});
  const mine = (used ?? []).filter((u) => u.jobId === jobId);
  const waiting = openPurchases(purchases).filter((p) => p.jobId === jobId);
  const job = jobs.find((j) => j.id === jobId);
  const waitingKey = waiting.map((p) => p.id).join(',');
  // Where each part order stands in Odoo: with the buyer, ordered, or received by the warehouse.
  useEffect(() => {
    if (!client || !waitingKey) return;
    let live = true;
    for (const id of waitingKey.split(',')) {
      jobOrderState(client, id).then((st) => live && setWhere((w) => ({ ...w, [id]: st })), () => undefined);
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, waitingKey]);
  const customer = job?.customer ?? '';
  const fromTicket = ticketParts(job?.ticket, items, used ?? [], jobId, purchases);
  // Once the work is done the "order it before Create invoice" prompt no longer applies.
  const missing = job?.steps?.workDoneAt ? [] : unaccountedParts(job?.ticket, items, jobId, purchases).filter((p) => p.why === 'not-on-truck');
  const bought = boughtParts(job?.ticket);
  // What to order without looking it up: only the job's parts the truck can't cover.
  const wanted = partsToOrder(job?.ticket, items, used ?? [], jobId, purchases);
  const leftOnTruck = (itemId: string) => items.find((i) => i.id === itemId)?.onHand;
  const order = (o: { part?: PartToOrder; q?: string }) => (client ? setOrdering(o) : setNote('Sign in to Odoo (Team) to order a part for this job.'));
  const orderLine = (lineId: string, name: string) => {
    const id = job?.ticket?.lines.find((l) => l.id === lineId)?.productId;
    const part = wanted.find((w) => w.id === id);
    order(part ? { part } : { q: name });
  };
  const markBought = (lineId: string, on: boolean) => setTicket(jobId, (t) => ({ ...t, bought: on ? [...(t.bought ?? []), lineId] : (t.bought ?? []).filter((x) => x !== lineId) }));

  const run = async (key: string, fn: () => Promise<string>) => {
    setBusy(key);
    setNote(null);
    try {
      setNote(await fn());
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const [serialFor, setSerialFor] = useState<StockItem | null>(null);
  const [serial, setSerial] = useState('');
  const [scanSerial, setScanSerial] = useState(false);
  const takeNow = (item: StockItem, sn?: string) => {
    takeParts(item.id, 1, jobId, sn);
    setNote(item.onHand <= 0 ? `${item.name}: the truck count was already 0. Count the truck when you can.` : `${item.name} taken off the truck${sn ? ` (serial ${sn})` : ''}.`);
  };
  // A part Odoo tracks by serial asks for the serial first; any other part is taken straight away.
  const take = (item: StockItem) => {
    if (client && item.odooId) {
      needsSerial(client, item.odooId).then((yes) => {
        if (yes) {
          setSerial('');
          setSerialFor(item);
        } else takeNow(item);
      });
    } else takeNow(item);
  };

  return (
    <View style={styles.card} testID="job-parts">
      <Text style={styles.label}>Parts off the truck</Text>
      {missing.map((p) => (
        <View key={`m-${p.lineId}`} style={styles.waiting} testID={`job-part-missing-${p.lineId}`}>
          <Text style={styles.body}>
            {p.qty} x {p.name}
          </Text>
          <Text style={styles.note}>On the ticket, but not on the truck.</Text>
          <View style={styles.pills}>
            <Pill label="Order it" onPress={() => orderLine(p.lineId, p.name)} testID={`job-part-missing-order-${p.lineId}`} />
            <Pill label="Bought it for this job" onPress={() => markBought(p.lineId, true)} testID={`job-part-missing-bought-${p.lineId}`} />
          </View>
        </View>
      ))}
      {bought.map((l) => (
        <View key={`b-${l.id}`} style={styles.line} testID={`job-part-bought-${l.id}`}>
          <Text style={[styles.body, styles.grow]}>
            {l.qty} x {l.name}
          </Text>
          <Text style={styles.note}>Bought for this job</Text>
          <Pressable onPress={() => markBought(l.id, false)} accessibilityRole="button" accessibilityLabel={`${l.name} wasn't bought for this job`} testID={`job-part-bought-undo-${l.id}`} style={styles.undo}>
            <Text style={styles.undoText}>Undo</Text>
          </Pressable>
        </View>
      ))}
      {mine.length === 0 && fromTicket.length === 0 && missing.length === 0 && bought.length === 0 ? <Text style={styles.note}>No parts used yet.</Text> : null}
      {fromTicket.length > 0 ? (
        <Text style={styles.note} testID="job-parts-from-ticket">
          {fromTicket.reduce((n, p) => n + p.qty, 0) === 1 ? "The ticket's part comes" : `The ticket's ${fromTicket.reduce((n, p) => n + p.qty, 0)} parts come`} off your truck when you create the invoice.
        </Text>
      ) : null}
      {mine.map((u) => (
        <View key={u.id} style={styles.line}>
          <Text style={[styles.body, styles.grow]}>
            {u.qty} x {u.name}
          </Text>
          {leftOnTruck(u.itemId) !== undefined ? (
            <Text style={[styles.note, leftOnTruck(u.itemId)! <= 0 && styles.out]} accessibilityLabel={`${leftOnTruck(u.itemId)} left on the truck`} testID={`job-part-left-${u.id}`}>
              {`${leftOnTruck(u.itemId)} left`}
            </Text>
          ) : null}
          {u.move && u.sentAt ? (
            // Already taken off in Odoo, so there is no Undo. With no truck item to count, say so instead.
            leftOnTruck(u.itemId) === undefined ? <Text style={styles.note} testID={`job-part-moved-${u.id}`}>In Odoo</Text> : null
          ) : (
            <Pressable onPress={() => undoUse(u.id)} accessibilityRole="button" accessibilityLabel={`Put ${u.name} back on the truck`} testID={`job-part-undo-${u.id}`} style={styles.undo}>
              <Text style={styles.undoText}>Undo</Text>
            </Pressable>
          )}
        </View>
      ))}
      {waiting.map((po) => (
        <View key={po.id} style={styles.waiting} testID={`job-po-${po.name}`}>
          <Text style={styles.body}>
            {po.lines.map((l) => `${l.qty} x ${items.find((i) => i.id === l.itemId)?.name ?? 'part'}`).join(', ')}
          </Text>
          <Text style={styles.note} testID={`job-po-status-${po.name}`}>
            {po.name} ·{' '}
            {where[po.id] === 'ready'
              ? `ready for you at the warehouse`
              : where[po.id] === 'ordered'
                ? `ordered from ${po.supplier}, waiting for the warehouse to receive it`
                : po.draft || where[po.id] === 'buyer'
                  ? 'with the buyer to review and send'
                  : `pick up at ${po.supplier} when it is in`}
          </Text>
          {where[po.id] === 'ready' ? (
            <Button
              label={busy === po.id ? 'Putting it on the job…' : 'Got it, put it on this job'}
              onPress={() =>
                !busy &&
                client &&
                run(po.id, async () => ((await claimOrder(client, po.id)) ? `${po.name} is on your truck and on this job.` : `Odoo wants ${po.name} finished there. Ask the warehouse.`))
              }
              testID={`job-po-received-${po.name}`}
            />
          ) : null}
        </View>
      ))}
      {note ? (
        <Text style={styles.note} testID="job-parts-note">
          {note}
        </Text>
      ) : null}
      <Text style={styles.note}>Used something that isn't on the ticket?</Text>
      <View style={styles.pills}>
        <Pill label="Scan it" onPress={() => setScanning(true)} testID="job-parts-scan" />
        <Pill label="Pick from truck" onPress={() => setPicking(true)} testID="job-parts-pick" />
        <Pill label="Order a part" onPress={() => order(wanted.length === 1 ? { part: wanted[0] } : {})} testID="job-parts-order" />
      </View>
      <BarcodeScanner
        visible={scanning}
        title="Scan a part used"
        onCode={(code) => {
          setScanning(false);
          const item = findByCode(items, code);
          if (item) take(item);
          else setNote(`Nothing on the truck has the code ${code}. Tap "Order a part" to get it.`);
        }}
        onClose={() => setScanning(false)}
      />
      {serialFor ? (
        <View style={styles.waiting} testID="job-serial">
          <Text style={styles.body}>{`${serialFor.name} has a serial number. Type it or scan it.`}</Text>
          <TextInput value={serial} onChangeText={setSerial} placeholder="Serial number" placeholderTextColor={colors.muted} autoCapitalize="characters" autoCorrect={false} accessibilityLabel="Serial number" testID="job-serial-input" style={styles.input} />
          <View style={styles.row}>
            <Button label="Scan it" onPress={() => setScanSerial(true)} testID="job-serial-scan" />
            <Button
              label="Take it"
              onPress={() => {
                if (!serial.trim()) return setNote('This part needs its serial number.');
                takeNow(serialFor, serial.trim());
                setSerialFor(null);
              }}
              testID="job-serial-take"
            />
            <Button label="Cancel" onPress={() => setSerialFor(null)} testID="job-serial-cancel" />
          </View>
          <BarcodeScanner visible={scanSerial} title="Scan the serial number" onCode={(code) => { setScanSerial(false); setSerial(code.trim()); }} onClose={() => setScanSerial(false)} />
        </View>
      ) : null}
      {picking ? <TruckPicker items={items} onPick={(i) => { setPicking(false); take(i); }} onClose={() => setPicking(false)} /> : null}
      {ordering !== false && client ? (
        <OrderSheet
          initial={ordering.q}
          part={ordering.part}
          wanted={wanted}
          onTruck={(id) => items.find((i) => i.odooId === id)?.onHand ?? 0}
          vendors={suppliers.filter((x) => x.odooId).map((x) => x.name).sort((a, b) => a.localeCompare(b))}
          read={async (id) => (await readProducts(client, [id]))[0]}
          search={(q) => searchProducts(client, q)}
          make={async (name) => ({ id: await createProduct(client, { name }), name, code: '', barcode: '', costCents: 0 })}
          onClose={() => setOrdering(false)}
          onSend={(o) => {
            setOrdering(false);
            run('order', async () => {
              const po = await orderForJob(client, { ...o, pickup: true, jobId, jobName: customer, ...(job?.odooJob?.model === 'fsm.order' ? { forOrderId: job.odooJob.id } : {}) });
              return `${po.name} is a draft for the buyer to review and send to ${po.supplier}${po.unpriced ? '. It has no price yet, so the buyer will add one' : ''}. When the warehouse has it, it shows here as ready for you.`;
            });
          }}
        />
      ) : null}
    </View>
  );
}

interface PartOrder {
  product: StockProduct;
  qty: number;
  supplier: string;
  pickup: boolean;
}

/** Opens on the job's own part when it is known. Otherwise picks one: from the job, the price book, all of Odoo, or makes it. Then how many and who from. The last tap only makes a draft for the buyer; parts are always picked up. */
function OrderSheet({ initial = '', part, wanted = [], onTruck, vendors = [], read, search, make, onSend, onClose }: { initial?: string; part?: PartToOrder; wanted?: PartToOrder[]; onTruck: (id: number) => number; vendors?: string[]; read: (id: number) => Promise<StockProduct | undefined>; search: (q: string) => Promise<StockProduct[]>; make: (name: string) => Promise<StockProduct>; onSend: (o: PartOrder) => void; onClose: () => void }) {
  const styles = useStyles();
  // What the price book was last searched for, kept for "Different part".
  const [q, setQ] = useState(initial);
  // Matches from all of Odoo, for the words they were looked up with.
  const [found, setFound] = useState<{ q: string; list: StockProduct[] } | null>(null);
  const [looking, setLooking] = useState(false);
  // The price book stays folded away while the job has parts of its own to order.
  const [other, setOther] = useState(wanted.length === 0 || !!initial);
  // Reading the job's own part from Odoo: the price book stays out of the way until that's done.
  const [opening, setOpening] = useState(!!part);
  const [err, setErr] = useState<string | null>(null);
  const [product, setProduct] = useState<StockProduct | null>(null);
  const [qty, setQty] = useState(1);
  const [supplier, setSupplier] = useState('');
  const { book } = usePriceBook();

  const look = async (fn: () => Promise<void>) => {
    if (looking) return;
    setLooking(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLooking(false);
    }
  };
  const choose = (p: StockProduct, n = 1) => {
    setProduct(p);
    setQty(Math.max(1, Math.ceil(n)));
    setSupplier(p.vendor?.name ?? '');
  };

  const pick = (i: { id: number; name: string; qty?: number }) =>
    look(async () => {
      const p = await read(i.id);
      if (!p) throw new Error(`${i.name} isn't in Odoo any more. Pick another part.`);
      choose(p, i.qty);
    });
  useEffect(() => {
    if (part) pick(part).finally(() => setOpening(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardBackdrop style={styles.backdrop}>
        <View style={[styles.sheet, !product && !opening && other && styles.tall]} testID="job-order-sheet">
          <View style={styles.titleRow}>
            <Text style={styles.title}>{product ? 'Order it' : 'Order a part'}</Text>
            <Pressable onPress={onClose} style={styles.undo} accessibilityRole="button" testID="job-order-close">
              <Text style={styles.undoText}>Close</Text>
            </Pressable>
          </View>
          {err ? <Text style={styles.error} testID="job-order-error">{err}</Text> : null}
          <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
            {opening ? (
              <Text style={styles.body}>{`Getting ${part?.name} from Odoo…`}</Text>
            ) : !product ? (
              <>
                {looking ? <Text style={styles.note}>Asking Odoo…</Text> : null}
                {wanted.length > 0 ? (
                  <>
                    <Text style={styles.label}>Needs ordering</Text>
                    {wanted.map((w) => (
                      <Pressable key={w.id} onPress={() => pick(w)} accessibilityRole="button" testID={`job-order-wanted-${w.id}`} style={({ pressed }) => [styles.pick, pressed && styles.pressed]}>
                        <PartPhoto book={book} id={w.id} />
                        <View style={styles.grow}>
                          <Text style={styles.body}>{`${w.qty} x ${w.name}`}</Text>
                          <Text style={styles.note}>{onTruck(w.id) > 0 ? `Only ${onTruck(w.id)} on truck` : 'None on truck'}</Text>
                        </View>
                        <Pill label="Order" onPress={() => pick(w)} testID={`job-order-wanted-go-${w.id}`} />
                      </Pressable>
                    ))}
                    <Pressable onPress={() => setOther((o) => !o)} accessibilityRole="button" accessibilityState={{ expanded: other }} testID="job-order-other" style={({ pressed }) => [styles.fold, pressed && styles.pressed]}>
                      <Text style={[styles.label, styles.grow]}>Something else</Text>
                      <Text style={styles.label}>{other ? '▴' : '▾'}</Text>
                    </Pressable>
                  </>
                ) : null}
                {other ? <PriceBookScreen
                  kind="material"
                  pick={{
                    label: 'Order',
                    initialQuery: q,
                    onPick: (i) => pick({ id: i.id, name: i.name }),
                    below: (words) => {
                      const list = found?.q === words ? found.list : null;
                      return (
                        <View style={styles.list}>
                          <Text style={styles.note}>Not here? Odoo may have parts you don't sell.</Text>
                          <Button label={looking ? 'Looking…' : 'Search all of Odoo'} onPress={() => look(async () => { setQ(words); setFound({ q: words, list: await search(words) }); })} testID="job-order-go" />
                          {list?.map((p) => (
                            <Pressable key={p.id} onPress={() => choose(p)} accessibilityRole="button" testID={`job-order-pick-${p.id}`} style={({ pressed }) => [styles.pick, pressed && styles.pressed]}>
                              <View style={styles.grow}>
                                {p.variant && p.baseName ? <Text style={styles.note}>{p.baseName}</Text> : null}
                                <Text style={styles.body}>{p.variant ?? p.name}</Text>
                              </View>
                              {p.code ? <Text style={styles.note}>{p.code}</Text> : null}
                            </Pressable>
                          ))}
                          {list && list.length === 0 ? (
                            <>
                              <Text style={styles.body}>No product in Odoo matches.</Text>
                              <Button label={looking ? 'Making…' : `Make "${words}" in Odoo`} onPress={() => look(async () => choose(await make(words)))} testID="job-order-make" />
                            </>
                          ) : null}
                        </View>
                      );
                    },
                  }}
                /> : null}
              </>
            ) : (
              <>
                <View style={styles.line}>
                  <PartPhoto book={book} id={product.id} />
                  <View style={styles.grow}>
                    <Text style={styles.body}>{product.name}</Text>
                    {product.code ? <Text style={styles.note}>{product.code}</Text> : null}
                  </View>
                </View>
                <View style={styles.line}>
                  <Button label="−" onPress={() => setQty((n) => Math.max(1, n - 1))} testID="job-order-minus" />
                  <Text style={[styles.count, styles.qty]} testID="job-order-qty">
                    {qty}
                  </Text>
                  <Button label="+" onPress={() => setQty((n) => n + 1)} testID="job-order-plus" />
                </View>
                {vendors.length > 0 ? <ChipRow options={vendors.map((v) => ({ label: v, value: v }))} value={supplier} onChange={setSupplier} scroll testID="job-order-vendors" /> : null}
                <TextInput value={supplier} onChangeText={setSupplier} placeholder={vendors.length > 0 ? 'Vendor (pick one above or type)' : 'Who to order it from'} placeholderTextColor={colors.muted} accessibilityLabel="Supplier" testID="job-order-supplier" style={styles.input} />
                <Text style={styles.note}>Makes a draft purchase order in Odoo for this job. The buyer reviews it and sends it to {supplier.trim() || 'the vendor'}. You pick it up when the warehouse has it.</Text>
                <Pressable
                  onPress={() => supplier.trim() && onSend({ product, qty, supplier: supplier.trim(), pickup: true })}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !supplier.trim() }}
                  testID="job-order-send"
                  style={({ pressed }) => [styles.button, styles.primary, !supplier.trim() && styles.disabled, pressed && styles.pressed]}
                >
                  {({ pressed }) => <Text style={[styles.buttonText, !pressed && styles.primaryText]}>{supplier.trim() ? 'Order it for the buyer to review' : 'Add the vendor first'}</Text>}
                </Pressable>
                <Button label="Different part" onPress={() => { setProduct(null); setOther(true); }} testID="job-order-back" />
              </>
            )}
          </ScrollView>
        </View>
      </KeyboardBackdrop>
    </Modal>
  );
}

/** A part's photo from the price book, or nothing when it has none. */
function PartPhoto({ book, id }: { book: PriceBook; id?: number }) {
  const styles = useStyles();
  const item = id ? book.items.find((i) => i.id === id) : undefined;
  const uri = usePhoto(book.source, item ? [itemPhoto(item)] : []);
  return uri ? <ProductPhoto uri={uri} style={styles.photo} /> : null;
}

function TruckPicker({ items, onPick, onClose }: { items: StockItem[]; onPick: (i: StockItem) => void; onClose: () => void }) {
  const styles = useStyles();
  const [q, setQ] = useState('');
  const { book } = usePriceBook();
  const k = q.trim().toLowerCase();
  const list = items.filter((i) => !k || i.name.toLowerCase().includes(k) || i.sku.toLowerCase().includes(k)).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardBackdrop style={styles.backdrop}>
        <View style={styles.sheet} testID="truck-picker">
          <View style={styles.titleRow}>
            <Text style={styles.title}>Pick from truck</Text>
            <Pressable onPress={onClose} style={styles.undo} accessibilityRole="button" testID="truck-picker-close">
              <Text style={styles.undoText}>Close</Text>
            </Pressable>
          </View>
          <TextInput value={q} onChangeText={setQ} placeholder="Search the truck" placeholderTextColor={colors.muted} accessibilityLabel="Search the truck" testID="truck-picker-search" style={styles.input} />
          <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
            {list.length === 0 ? <Text style={styles.body}>{items.length === 0 ? 'Nothing in Truck stock yet.' : 'No match.'}</Text> : null}
            {list.map((i) => (
              <Pressable key={i.id} onPress={() => onPick(i)} accessibilityRole="button" testID={`truck-pick-${i.id}`} style={({ pressed }) => [styles.pick, pressed && styles.pressed]}>
                <PartPhoto book={book} id={i.odooId} />
                <View style={styles.grow}>
                  <Text style={styles.body}>{i.name}</Text>
                  <Text style={styles.note}>{[`${i.onHand} on truck`, i.sku].filter(Boolean).join(' · ')}</Text>
                </View>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </KeyboardBackdrop>
    </Modal>
  );
}

function Button({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) {
  const styles = useStyles();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" testID={testID} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles(() => ({
  card: { backgroundColor: colors.card, borderRadius: radius.card, borderWidth: bw(1), borderColor: colors.line, padding: sp(14), gap: sp(8) },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: sp(8) },
  label: { fontSize: fs(15), fontWeight: '800', color: colors.muted },
  body: { fontSize: type.body, fontWeight: '700', color: colors.text },
  note: { fontSize: fs(16), fontWeight: '700', color: colors.muted },
  out: { color: colors.stop },
  line: { flexDirection: 'row', alignItems: 'center', gap: sp(8) },
  grow: { flex: 1 },
  row: { flexDirection: 'row', gap: sp(8) },
  undo: { minHeight: touch.min, paddingHorizontal: sp(12), justifyContent: 'center' },
  undoText: { fontSize: type.body, fontWeight: '800', color: colors.text, textDecorationLine: 'underline' },
  button: { flex: 1, minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: sp(8), backgroundColor: colors.card },
  buttonText: { fontSize: type.body, fontWeight: '800', color: colors.text, textAlign: 'center' },
  pressed: { backgroundColor: colors.info },
  backdrop: { flex: 1, backgroundColor: colors.backdrop, justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: sp(16), gap: sp(10), maxHeight: '85%' },
  fold: { minHeight: touch.min, flexDirection: 'row', alignItems: 'center', gap: sp(8), paddingRight: sp(12) },
  tall: { height: '94%', maxHeight: '94%' },
  photo: { width: 72, height: 60, borderRadius: rad(8) },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: type.value, fontWeight: '800', color: colors.text },
  input: { minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(14), fontSize: type.body, fontWeight: '700', color: colors.text },
  list: { gap: sp(8), paddingBottom: sp(8) },
  pick: { minHeight: touch.min, flexDirection: 'row', alignItems: 'center', gap: sp(8), paddingHorizontal: sp(12), paddingVertical: sp(8), borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border },
  count: { fontSize: type.value, fontWeight: '800', color: colors.text },
  qty: { minWidth: 48, textAlign: 'center' },
  waiting: { gap: sp(6), borderWidth: bw(1.5), borderColor: colors.border, borderRadius: rad(14), padding: sp(10) },
  primary: { backgroundColor: colors.selected, borderColor: colors.selected },
  primaryText: { color: colors.onSelected },
  disabled: { opacity: 0.5 },
  error: { fontSize: fs(16), fontWeight: '800', color: colors.stop },
}));
