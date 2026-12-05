import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Text } from '../components/AppText';
import { Action } from '../components/Buttons';
import { CheckResult, runSetupCheck, setupSummary } from '../lib/setupCheck';
import { useOdoo } from '../lib/useOdoo';
import { colors, type, bw, fs, rad, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

const MARK: Record<CheckResult['state'], string> = { ok: '✓', missing: '✗', warn: '!', info: 'i' };

const RANK: Record<CheckResult['state'], number> = { missing: 0, warn: 1, info: 2, ok: 3 };
/** Rows that need a look first, then optional notes, then what passes; keeps the original order inside each group. */
const sortByNeed = (rs: CheckResult[]): CheckResult[] => rs.map((r, i) => ({ r, i })).sort((a, b) => RANK[a.r.state] - RANK[b.r.state] || a.i - b.i).map((x) => x.r);

/** Checks what this version needs in Odoo and says how to fix what's missing. Read-only. */
export function SetupCheckScreen() {
  const styles = useStyles();
  const { client, status } = useOdoo();
  const [results, setResults] = useState<CheckResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useRef(0);

  const check = useCallback(async () => {
    const n = ++run.current;
    setBusy(true);
    const r = await runSetupCheck(client).catch((): CheckResult[] => [{ id: 'error', label: 'Odoo', state: 'missing', detail: "Couldn't reach Odoo.", fix: 'Check the signal and try again.' }]);
    if (n !== run.current) return;
    setResults(r);
    setBusy(false);
  }, [client]);

  useEffect(() => {
    if (status !== 'loading' && status !== 'signingIn') check();
  }, [status, check]);

  return (
    <View style={styles.stack} testID="setup-check">
      <Text style={styles.note}>What this version of the app needs in Odoo. Nothing in Odoo is changed here.</Text>
      {results ? (
        <Text style={styles.summary} testID="setup-summary">
          {setupSummary(results)}
        </Text>
      ) : null}
      {sortByNeed(results ?? []).map((r) => (
        <View key={r.id} style={[styles.row, r.state === 'missing' ? styles.rowBad : r.state === 'warn' ? styles.rowWarn : null]} testID={`setup-${r.id}`}>
          <Text style={[styles.mark, r.state === 'ok' ? styles.ok : r.state === 'missing' ? styles.bad : r.state === 'warn' ? styles.warn : styles.info]} testID={`setup-${r.id}-${r.state}`}>
            {MARK[r.state]}
          </Text>
          <View style={styles.body}>
            <Text style={styles.label}>{r.label}</Text>
            <Text style={styles.detail}>{r.detail}</Text>
            {r.fix ? <Text style={styles.fix}>{r.fix}</Text> : null}
          </View>
        </View>
      ))}
      <Action label={busy ? 'Checking...' : 'Check again'} disabled={busy} onPress={check} testID="setup-recheck" />
    </View>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(12) },
  note: { fontSize: type.body, color: colors.muted, fontWeight: '600' },
  summary: { fontSize: type.value, fontWeight: '800', color: colors.text },
  row: { flexDirection: 'row', gap: sp(12), borderWidth: bw(1.5), borderColor: colors.border, borderRadius: rad(14), padding: sp(12) },
  mark: { width: 32, fontSize: fs(26), fontWeight: '800', textAlign: 'center' },
  ok: { color: colors.ok },
  bad: { color: colors.stop },
  warn: { color: colors.warn },
  info: { color: colors.muted },
  rowWarn: { borderColor: colors.warn, backgroundColor: colors.warnBg },
  rowBad: { borderColor: colors.stop },
  body: { flex: 1, gap: sp(2) },
  label: { fontSize: type.label, fontWeight: '800', color: colors.text },
  detail: { fontSize: fs(16), fontWeight: '700', color: colors.muted },
  fix: { fontSize: fs(16), fontWeight: '600', color: colors.text },
}));
