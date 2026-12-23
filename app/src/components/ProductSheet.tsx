import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { makeStyles } from '../lib/makeStyles';
import { itemPhoto, PriceBookItem } from '../lib/priceBook';
import { formatMoney } from '../lib/prices';
import type { Basket } from '../screens/PriceBookScreen';
import { colors, radius, touch, type, bw, fs, rad, sp } from '../theme';
import { Text } from './AppText';
import { Action } from './Buttons';
import { Icon } from './Icon';
import { ProductPhoto, usePhoto } from './ProductPhoto';

/**
 * One product, to look at with the customer: a big photo, what it is and its
 * price. What it costs us and how many are on the truck never show here. When
 * a ticket is being filled, it can be added from here too.
 */
export function ProductSheet({ item, source, favorite, onToggle, basket, onClose }: { item: PriceBookItem; source?: string; favorite: boolean; onToggle: () => void; basket?: Basket; onClose: () => void }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  // The small photo shows right away (and with no signal) until the big one is in.
  const small = usePhoto(source, [itemPhoto(item)]);
  const big = usePhoto(source, small ? [itemPhoto(item, 1024)] : []);
  const qty = basket?.qty(item.id) ?? 0;
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { paddingBottom: insets.bottom }]} testID="product-sheet">
        <View style={[styles.head, { paddingTop: insets.top + sp(10) }]}>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Back" testID="product-sheet-close" style={styles.close}>
            <Icon name="back" size={24} color={colors.onHead} />
          </Pressable>
          <Text style={styles.headText} numberOfLines={1}>{item.category[item.category.length - 1] ?? (item.kind === 'service' ? 'Service' : 'Part')}</Text>
          <Pressable onPress={onToggle} accessibilityRole="button" accessibilityLabel={favorite ? 'Remove from favorites' : 'Add to favorites'} accessibilityState={{ selected: favorite }} testID="product-sheet-star" style={styles.close}>
            <Text style={styles.star}>{favorite ? '★' : '☆'}</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.body}>
          {small ? <ProductPhoto uri={big || small} style={styles.photo} testID="product-sheet-photo" label={item.name} /> : null}
          <Text style={styles.name} accessibilityRole="header">{item.name}</Text>
          {item.category.length > 0 || item.code ? <Text style={styles.meta}>{[item.category.join(' › '), item.code].filter(Boolean).join(' · ')}</Text> : null}
          <Text style={styles.price} testID="product-sheet-price">{formatMoney(item.cents)}</Text>
          {item.details || item.description ? <Text style={styles.text} testID="product-sheet-text">{item.details || item.description}</Text> : null}
        </ScrollView>
        {basket ? (
          <View style={styles.dock}>
            {qty > 0 ? (
              <>
                <Pressable onPress={() => basket.step(item, -1)} accessibilityRole="button" accessibilityLabel="One fewer" testID="product-sheet-less" style={styles.step}><Text style={styles.stepText}>−</Text></Pressable>
                <Text style={styles.qty} testID="product-sheet-qty">{qty}</Text>
                <Pressable onPress={() => basket.step(item, 1)} accessibilityRole="button" accessibilityLabel="One more" testID="product-sheet-more" style={styles.step}><Text style={styles.stepText}>+</Text></Pressable>
                <Action label="Done" primary grow onPress={onClose} testID="product-sheet-done" />
              </>
            ) : (
              <Action label="Add this" primary grow onPress={() => basket.step(item, 1)} testID="product-sheet-add" />
            )}
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const useStyles = makeStyles(() => ({
  root: { flex: 1, backgroundColor: colors.bg },
  head: { flexDirection: 'row', alignItems: 'center', gap: sp(12), paddingHorizontal: sp(16), paddingBottom: sp(10), backgroundColor: colors.head },
  headText: { flex: 1, fontSize: type.big, fontWeight: '800', color: colors.onHead },
  close: { width: touch.min - 4, height: touch.min - 4, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' },
  star: { fontSize: fs(24), color: colors.onHead },
  body: { padding: sp(16), paddingBottom: sp(48), gap: sp(8) },
  photo: { width: '100%', aspectRatio: 1.25, borderRadius: rad(16), borderWidth: bw(1.5), borderColor: colors.line, padding: sp(12), marginBottom: sp(8) },
  name: { fontSize: fs(24), fontWeight: '800', color: colors.text },
  meta: { fontSize: fs(16), fontWeight: '600', color: colors.muted },
  price: { fontSize: fs(30), fontWeight: '800', color: colors.text },
  text: { fontSize: fs(17), lineHeight: fs(25), color: colors.text, marginTop: sp(6) },
  dock: { flexDirection: 'row', alignItems: 'center', gap: sp(10), padding: sp(12), backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line },
  step: { width: touch.min, height: touch.min, alignItems: 'center', justifyContent: 'center', borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.border, backgroundColor: colors.card },
  stepText: { fontSize: fs(24), fontWeight: '800', color: colors.text },
  qty: { minWidth: 28, textAlign: 'center', fontSize: type.value, fontWeight: '800', color: colors.text },
}));
