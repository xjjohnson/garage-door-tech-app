import { ReactNode, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { Action, Pill } from '../components/Buttons';
import { ProductPhoto, usePhoto } from '../components/ProductPhoto';
import { ProductSheet } from '../components/ProductSheet';
import { SectionTitle, Segmented } from '../components/controls';
import { formatMoney } from '../lib/prices';
import { categoryLevel, fetchedLabel, groupVariants, itemPhoto, itemsByIds, PriceBook, PriceBookItem, searchItems, sortByName, tilePhotos } from '../lib/priceBook';
import { usePriceBook } from '../lib/usePriceBook';
import { useStock } from '../lib/useStock';
import { colors, touch, type, bw, fs, rad, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

/** Items being picked for a ticket: how many of each, and the − and + buttons. */
export interface Basket {
  qty: (id: number) => number;
  step: (item: PriceBookItem, by: 1 | -1) => void;
}

/** Choosing one item, such as a part to order: tapping its row picks it. */
export interface PickOne {
  /** The button on each row, e.g. "Order". */
  label: string;
  onPick: (item: PriceBookItem) => void;
  /** What the search box starts with. */
  initialQuery?: string;
  /** Shown under the matches while searching, for what the price book doesn't have. */
  below?: (query: string) => ReactNode;
}

/** Rows drawn at first, and each time Show more is tapped. */
const ROWS = 40;

export type PriceBookTab = 'all' | 'favorites' | 'instock';

/**
 * Odoo's products and prices with their photos, browsed by category tiles with search, the tech's
 * own favorites, what is on their truck (In stock) and what sells most. With a basket, each item has + and −
 * (for adding several to a job at once); without, the price book is for looking up. Good /
 * better / best comes from Odoo's quotation templates, not from here.
 */
export function PriceBookScreen({ basket, now = Date.now, initialTab = 'all', kind, pick }: { basket?: Basket; pick?: PickOne; now?: () => number; initialTab?: PriceBookTab; kind?: 'service' | 'material' }) {
  const styles = useStyles();
  const { book: fullBook, loaded, favorites, toggle, refresh, busy, error, signedIn } = usePriceBook(now);
  const { items: stockItems } = useStock();
  const [query, setQuery] = useState(pick?.initialQuery ?? '');
  const [tab, setTab] = useState<PriceBookTab>(basket ? 'all' : initialTab);
  const [path, setPath] = useState<string[]>([]);
  const [looking, setLooking] = useState<PriceBookItem | null>(null);
  // Add a service shows only services, Add a material only goods; no kind shows everything.
  const book = useMemo(() => {
    if (!kind) return fullBook;
    const items = fullBook.items.filter((i) => i.kind === kind);
    const ids = new Set(items.map((i) => i.id));
    return { ...fullBook, items, frequent: fullBook.frequent.filter((id) => ids.has(id)) };
  }, [fullBook, kind]);

  const found = useMemo(() => searchItems(book.items, query), [book.items, query]);
  const level = useMemo(() => categoryLevel(book.items, path, book.shelves), [book.items, book.shelves, path]);
  const favItems = useMemo(() => sortByName(itemsByIds(book.items, favorites)), [book.items, favorites]);
  const frequent = useMemo(() => itemsByIds(book.items, book.frequent), [book.items, book.frequent]);
  // On the tech's truck: stock items linked to an Odoo product with some on hand.
  const onTruck = useMemo(() => {
    const m = new Map<number, number>();
    for (const i of stockItems) if (i.odooId && i.onHand > 0) m.set(i.odooId, (m.get(i.odooId) ?? 0) + i.onHand);
    return m;
  }, [stockItems]);
  const inStock = useMemo(() => sortByName(book.items.filter((i) => onTruck.has(i.id))), [book.items, onTruck]);
  const favSet = useMemo(() => new Set(favorites), [favorites]);

  const row = (i: PriceBookItem) => <ItemRow key={i.id} item={i} source={book.source} onTruck={onTruck.get(i.id)} favorite={favSet.has(i.id)} onToggle={() => toggle(i.id)} onOpen={() => (pick ? pick.onPick(i) : setLooking(i))} basket={basket} pick={pick?.label} />;
  const rows = (list: PriceBookItem[], key: string) => <Rows key={key} rows={list.map(row)} />;
  const searching = query.trim().length > 0;
  const tabs = (
    <Segmented
      options={[
        { value: 'all', label: 'All' },
        { value: 'favorites', label: favorites.length ? `Favorites (${favorites.length})` : 'Favorites' },
        { value: 'instock', label: inStock.length ? `In stock (${inStock.length})` : 'In stock' },
      ]}
      value={tab}
      onChange={setTab}
      testID="price-book-tabs"
    />
  );

  return (
    <View style={styles.stack} testID="price-book">
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search name, code or category"
        placeholderTextColor={colors.muted}
        returnKeyType="search"
        autoCorrect={false}
        accessibilityLabel="Search the price book"
        testID="price-book-search"
        style={styles.input}
      />
      {searching ? (
        <>
          <SectionTitle>{found.length === 1 ? '1 match' : `${found.length} matches`}</SectionTitle>
          {found.length === 0 ? <Text style={styles.note}>Nothing matches “{query.trim()}”.</Text> : rows(found, `found:${query.trim()}`)}
          {pick?.below?.(query.trim())}
        </>
      ) : (
        <>
          {tabs}
          {tab === 'instock' ? (
            inStock.length === 0 ? (
              <Text style={styles.note} testID="price-book-no-stock">Nothing from the price book is on your truck yet. Parts on your truck (Truck stock) show up here with how many you have.</Text>
            ) : (
              rows(inStock, 'instock')
            )
          ) : tab === 'favorites' ? (
            favItems.length === 0 ? (
              <Text style={styles.note}>Tap the star on any item to keep it here. Favorites are yours alone.</Text>
            ) : (
              rows(favItems, 'favorites')
            )
          ) : (
            <>
              {path.length > 0 ? (
                <View style={styles.trail} testID="price-book-trail">
                  {['All', ...path].map((name, n) => {
                    const here = n === path.length;
                    return (
                      <View key={`${n}-${name}`} style={styles.crumb}>
                        {n > 0 ? <Text style={styles.meta}>›</Text> : null}
                        {here ? (
                          <Text style={styles.crumbHere} accessibilityRole="header">{name}</Text>
                        ) : (
                          <Pressable onPress={() => setPath(path.slice(0, n))} accessibilityRole="button" accessibilityLabel={n === 0 ? 'All categories' : name} testID={n === path.length - 1 ? 'price-book-up' : `price-book-crumb-${n}`} style={({ pressed }) => [styles.crumbLink, pressed && styles.pressed]}>
                            <Text style={styles.crumbText}>{name}</Text>
                          </Pressable>
                        )}
                      </View>
                    );
                  })}
                </View>
              ) : null}
              {level.folders.length > 0 ? (
                <View style={styles.tiles}>
                  {level.folders.map((f) => (
                    <Tile key={f.name} book={book} path={[...path, f.name]} count={f.count} onPress={() => setPath([...path, f.name])} />
                  ))}
                </View>
              ) : null}
              {path.length === 0 && frequent.length > 0 ? (
                <>
                  <SectionTitle>Frequently used</SectionTitle>
                  {rows(frequent, 'frequent')}
                </>
              ) : null}
              {level.items.length > 0 ? (
                <>
                  {path.length === 0 && level.folders.length > 0 ? <SectionTitle>Other items</SectionTitle> : null}
                  <Rows key={path.join('/')} rows={groupVariants(level.items).map((g, n) => ('heading' in g ? <Text key={`h-${g.heading}-${n}`} style={styles.variantHeading}>{g.heading}</Text> : row(g.item)))} />
                </>
              ) : null}
              {loaded && book.items.length === 0 ? (
                <Text style={styles.note}>{signedIn ? (busy ? 'Loading prices from Odoo...' : 'No products in Odoo that can be sold yet.') : 'Sign in to Odoo (Jobs, then Team) to load your prices.'}</Text>
              ) : null}
            </>
          )}
        </>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Text style={styles.meta} testID="price-book-updated">
        {busy ? 'Updating from Odoo...' : fetchedLabel(book.fetchedAt, now())}. Prices, categories and descriptions are edited in Odoo.
      </Text>
      {signedIn ? <Action label={busy ? 'Updating...' : 'Update from Odoo'} onPress={refresh} disabled={busy} testID="price-book-refresh" /> : null}
      {looking ? <ProductSheet item={looking} source={book.source} favorite={favSet.has(looking.id)} onToggle={() => toggle(looking.id)} basket={basket} onClose={() => setLooking(null)} /> : null}
    </View>
  );
}

/** A list in a card, some at a time, so a long one stays quick. */
function Rows({ rows }: { rows: ReactNode[] }) {
  const styles = useStyles();
  const [shown, setShown] = useState(ROWS);
  return (
    <>
      <View style={styles.list}>{rows.slice(0, shown)}</View>
      {rows.length > shown ? <Action label={`Show more (${rows.length - shown})`} onPress={() => setShown((n) => n + ROWS)} testID="price-book-more" /> : null}
    </>
  );
}

/** A category: its picture from the online store, or a photo of something in it. */
function Tile({ book, path, count, onPress }: { book: PriceBook; path: string[]; count: number; onPress: () => void }) {
  const styles = useStyles();
  const name = path[path.length - 1]!;
  const refs = useMemo(() => tilePhotos(book, path), [book, path.join('/')]); // eslint-disable-line react-hooks/exhaustive-deps
  const uri = usePhoto(book.source, refs);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" testID={`price-book-cat-${name}`} style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
      {uri ? <ProductPhoto uri={uri} fit="cover" style={styles.tilePhoto} testID={`price-book-cat-photo-${name}`} /> : null}
      <View style={styles.tileText}>
        <Text style={styles.name} numberOfLines={2}>{name}</Text>
        <Text style={styles.meta}>{count === 1 ? '1 item' : `${count} items`}</Text>
      </View>
    </Pressable>
  );
}

function ItemRow({ item, source, onTruck, favorite, onToggle, onOpen, basket, pick }: { pick?: string; item: PriceBookItem; source?: string; onOpen: () => void; onTruck?: number; favorite: boolean; onToggle: () => void; basket?: Basket }) {
  const styles = useStyles();
  const qty = basket?.qty(item.id) ?? 0;
  const label = item.variant ?? item.name;
  const uri = usePhoto(source, [itemPhoto(item)]);
  const about = (item.details || item.description || '').replace(/\s+/g, ' ').trim();
  const small = [basket || pick ? '' : item.kind === 'service' ? 'Service' : 'Material', onTruck ? `${onTruck} on truck` : '', item.code].filter(Boolean).join(' · ');
  return (
    <View style={styles.item} testID={`price-book-item-${item.id}`}>
      {uri ? (
        <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${label}, photo`}>
          <ProductPhoto uri={uri} style={styles.photo} testID={`price-book-photo-${item.id}`} />
        </Pressable>
      ) : null}
      <View style={styles.grow}>
        <Pressable onPress={onOpen} accessibilityRole="button" accessibilityHint={pick ? 'Picks it' : 'Opens its page'} testID={`price-book-open-${item.id}`} style={({ pressed }) => [styles.open, pressed && styles.pressed]}>
          {item.variant && item.baseName ? <Text style={styles.meta}>{item.baseName}</Text> : null}
          <Text style={styles.name}>{label}</Text>
        </Pressable>
        <View style={styles.priceRow}>
          <View style={styles.grow}>
            <Text style={styles.price}>{formatMoney(item.cents)}</Text>
            {small ? <Text style={styles.meta} numberOfLines={1}>{small}</Text> : null}
          </View>
          {basket ? (
            <>
              {qty > 0 ? (
                <>
                  <StepButton label="−" name={`One fewer ${label}`} onPress={() => basket.step(item, -1)} testID={`price-book-less-${item.id}`} />
                  <Text style={styles.qty} testID={`price-book-qty-${item.id}`}>{qty}</Text>
                </>
              ) : null}
              <StepButton label="+" name={`Add ${label}`} onPress={() => basket.step(item, 1)} testID={`price-book-pick-${item.id}`} />
            </>
          ) : pick ? (
            <Pill label={pick} onPress={onOpen} testID={`price-book-choose-${item.id}`} />
          ) : (
            <Pressable
              onPress={onToggle}
              accessibilityRole="button"
              accessibilityLabel={favorite ? `Remove ${item.name} from favorites` : `Add ${item.name} to favorites`}
              accessibilityState={{ selected: favorite }}
              testID={`price-book-star-${item.id}`}
              style={({ pressed }) => [styles.star, pressed && styles.pressed]}
            >
              <Text style={[styles.starText, favorite && styles.starOn]}>{favorite ? '★' : '☆'}</Text>
            </Pressable>
          )}
        </View>
        {about ? <Text style={styles.meta} numberOfLines={2}>{about}</Text> : null}
      </View>
    </View>
  );
}

function StepButton({ label, name, onPress, testID }: { label: string; name: string; onPress: () => void; testID: string }) {
  const styles = useStyles();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={name} testID={testID} style={({ pressed }) => [styles.step, pressed && styles.pressed]}>
      <Text style={styles.stepText}>{label}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(12) },
  grow: { flex: 1, gap: sp(2) },
  note: { fontSize: fs(16), color: colors.muted, lineHeight: fs(22) },
  meta: { fontSize: fs(15), fontWeight: '600', color: colors.muted },
  variantHeading: { fontSize: fs(16), fontWeight: '800', color: colors.text, paddingHorizontal: sp(12), paddingTop: sp(12) },
  error: { fontSize: type.body, fontWeight: '800', color: colors.stop },
  input: { minHeight: touch.min, borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(14), fontSize: type.body, fontWeight: '700', color: colors.text, backgroundColor: colors.card },
  trail: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: sp(6) },
  crumb: { flexDirection: 'row', alignItems: 'center', gap: sp(6), minHeight: touch.min },
  crumbLink: { minHeight: touch.min, minWidth: 32, justifyContent: 'center' },
  crumbText: { fontSize: type.body, fontWeight: '800', color: colors.selected },
  crumbHere: { fontSize: type.body, fontWeight: '800', color: colors.text },
  list: { borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.line, backgroundColor: colors.card, overflow: 'hidden' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: sp(12) },
  tile: { width: '48.5%', borderRadius: rad(14), borderWidth: bw(1.5), borderColor: colors.line, backgroundColor: colors.card, overflow: 'hidden' },
  tilePhoto: { width: '100%', aspectRatio: 1.65 },
  tileText: { padding: sp(12), gap: sp(2), minHeight: touch.min, justifyContent: 'center' },
  photo: { width: 96, height: 80, borderRadius: rad(8) },
  open: { gap: sp(2) },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: sp(8), minHeight: touch.min },
  item: { minHeight: touch.min, flexDirection: 'row', alignItems: 'flex-start', gap: sp(8), paddingHorizontal: sp(12), paddingVertical: sp(10), borderBottomWidth: 1, borderBottomColor: colors.line },
  name: { fontSize: type.body, fontWeight: '800', color: colors.text },
  price: { fontSize: type.body, fontWeight: '800', color: colors.text },
  step: { width: touch.min, height: touch.min, alignItems: 'center', justifyContent: 'center', borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.border, backgroundColor: colors.card },
  stepText: { fontSize: fs(24), fontWeight: '800', color: colors.text },
  qty: { minWidth: 24, textAlign: 'center', fontSize: type.value, fontWeight: '800', color: colors.text },
  star: { minWidth: touch.min, minHeight: touch.min, alignItems: 'center', justifyContent: 'center', borderRadius: rad(10) },
  starText: { fontSize: fs(30), color: colors.text },
  starOn: { color: colors.selected },
  pressed: { backgroundColor: colors.info },
}));
