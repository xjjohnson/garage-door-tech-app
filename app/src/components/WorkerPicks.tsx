import { Pressable, View } from 'react-native';
import { Text } from './AppText';
import { Icon } from './Icon';
import { makeStyles } from '../lib/makeStyles';
import type { OdooUser } from '../lib/odoo';
import { colors, radius, touch, type, bw, fs, rad, sp } from '../theme';

/** One row per worker with their load for the day, to pick who a job goes to. Shared by Dispatch's Assign sheet and the booking sheet. */
export function WorkerPicks({ techs, me, value, onChange, line, suggested, none, testID }: { techs: OdooUser[]; me: number; value: number; onChange: (id: number) => void; line: (id: number) => string; suggested?: number; /** A last row that clears the worker, with its label. */ none?: string; testID?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.picks} testID={testID}>
      {techs.map((w) => {
        const on = value === w.id;
        return (
          <Pressable key={w.id} onPress={() => onChange(w.id)} accessibilityRole="radio" accessibilityState={{ selected: on }} testID={`worker-${w.id}`} style={({ pressed }) => [styles.pick, w.id === suggested && styles.pickSug, on && styles.pickOn, pressed && styles.pressed]}>
            <Text style={styles.avatar}>{w.name.trim().split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase() ?? '').join('')}</Text>
            <View style={styles.grow}>
              <Text style={styles.pickName}>{w.id === me ? 'Me' : w.name}</Text>
              <Text style={styles.sub}>{line(w.id)}</Text>
            </View>
            {on ? <Icon name="check" size={22} color={colors.selected} /> : null}
          </Pressable>
        );
      })}
      {none ? (
        <Pressable onPress={() => onChange(0)} accessibilityRole="radio" accessibilityState={{ selected: value === 0 }} style={({ pressed }) => [styles.pick, value === 0 && styles.pickOn, pressed && styles.pressed]}>
          <View style={styles.grow}>
            <Text style={styles.pickName}>{none}</Text>
          </View>
          {value === 0 ? <Icon name="check" size={22} color={colors.selected} /> : null}
        </Pressable>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  picks: { gap: sp(8) },
  grow: { flex: 1 },
  pick: { minHeight: touch.min + 4, flexDirection: 'row', alignItems: 'center', gap: sp(12), padding: sp(10), borderRadius: radius.card, borderWidth: bw(1.5), borderColor: colors.line, backgroundColor: colors.card },
  pickSug: { backgroundColor: colors.info },
  pickOn: { borderColor: colors.selected },
  pressed: { backgroundColor: colors.info },
  pickName: { fontSize: type.body, fontWeight: '800', color: colors.text },
  sub: { fontSize: fs(14), fontWeight: '700', color: colors.muted },
  avatar: { width: 38, height: 38, borderRadius: rad(19), textAlign: 'center', textAlignVertical: 'center', lineHeight: 38, overflow: 'hidden', fontSize: fs(14), fontWeight: '800', color: colors.selected, backgroundColor: colors.info },
}));
