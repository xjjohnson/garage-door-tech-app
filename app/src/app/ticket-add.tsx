import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Text } from '../components/AppText';
import { Action } from '../components/Buttons';
import { Dock, Page } from '../components/Page';
import { useBackStep } from '../lib/backStep';
import { makeStyles } from '../lib/makeStyles';
import { PriceBookItem } from '../lib/priceBook';
import { formatMoney } from '../lib/prices';
import { addItem, newLineId } from '../lib/ticket';
import { useJobs } from '../lib/useJobs';
import { PriceBookScreen } from '../screens/PriceBookScreen';
import { colors, fs, sp } from '../theme';

interface Picked {
  item: PriceBookItem;
  qty: number;
}

/**
 * /ticket-add?id=<job id>&kind=service|material&section=<heading id>: pick from the price book onto the job's
 * ticket, as many items as needed in one trip. Nothing is on the ticket until Add to ticket.
 */
export default function TicketAddRoute() {
  const { id, kind, section } = useLocalSearchParams<{ id: string; kind?: string; section?: string }>();
  const styles = useStyles();
  const { setTicket } = useJobs();
  const [picked, setPicked] = useState<Picked[]>([]);
  const [leaving, setLeaving] = useState(false);
  const count = picked.reduce((n, p) => n + p.qty, 0);
  const total = picked.reduce((n, p) => n + p.qty * p.item.cents, 0);
  const only = kind === 'service' || kind === 'material' ? kind : undefined;
  const back = () => router.canGoBack() && router.back();
  // Going back with items picked asks first; going back again leaves.
  useBackStep(() => (leaving ? back() : setLeaving(true)), count > 0);
  const step = (item: PriceBookItem, by: 1 | -1) => {
    setLeaving(false);
    setPicked((prev) => {
      const have = prev.find((p) => p.item.id === item.id);
      if (!have) return by > 0 ? [...prev, { item, qty: 1 }] : prev;
      return prev.flatMap((p) => (p !== have ? [p] : p.qty + by > 0 ? [{ item, qty: p.qty + by }] : []));
    });
  };
  const add = () => {
    // Typed as the kind it was added from, so it shows in that list.
    setTicket(id, (t) => picked.reduce((cur, p, i) => addItem(cur, only ? { ...p.item, kind: only } : p.item, newLineId(Date.now() + i), section || undefined, p.qty), t));
    back();
  };
  return (
    <Page title={only === 'service' ? 'Add labor' : only === 'material' ? 'Add parts' : 'Add to the ticket'} testID="ticket-add-page">
      <PriceBookScreen basket={{ qty: (x) => picked.find((p) => p.item.id === x)?.qty ?? 0, step }} kind={only} />
      {count > 0 ? (
        <Dock>
          {leaving ? (
            <>
              <Text style={styles.warn} testID="ticket-add-leaving">{count === 1 ? "1 item isn't" : `${count} items aren't`} on the ticket yet.</Text>
              <Action label="Leave without adding" onPress={back} testID="ticket-add-leave" />
            </>
          ) : null}
          <View style={styles.bar}>
            <View style={styles.grow}>
              <Text style={styles.meta} testID="ticket-add-count">{count === 1 ? '1 item' : `${count} items`} · before tax</Text>
              <Text style={styles.total} testID="ticket-add-total" numberOfLines={1} adjustsFontSizeToFit>{formatMoney(total)}</Text>
            </View>
            <Action label="Add to ticket" primary onPress={add} testID="ticket-add-go" />
          </View>
        </Dock>
      ) : null}
    </Page>
  );
}

const useStyles = makeStyles(() => ({
  bar: { flexDirection: 'row', alignItems: 'center', gap: sp(12) },
  grow: { flex: 1 },
  meta: { fontSize: fs(15), fontWeight: '600', color: colors.muted },
  total: { fontSize: fs(28), fontWeight: '800', color: colors.text },
  warn: { fontSize: fs(16), fontWeight: '800', color: colors.stop },
}));
