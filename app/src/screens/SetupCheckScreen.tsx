import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Text } from '../components/AppText';
import { Action } from '../components/Buttons';
import { CheckResult, runSetupCheck, setupSummary } from '../lib/setupCheck';
import { FixPlan, isOdooAdmin, planFix } from '../lib/setupFix';
import { useOdoo } from '../lib/useOdoo';
import { colors, type, bw, fs, rad, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

const MARK: Record<CheckResult['state'], string> = { ok: '✓', missing: '✗', warn: '!', info: 'i' };

const RANK: Record<CheckResult['state'], number> = { missing: 0, warn: 1, info: 2, ok: 3 };
/** Rows that need a look first, then optional notes, then what passes; keeps the original order inside each group. */
const sortByNeed = (rs: CheckResult[]): CheckResult[] => rs.map((r, i) => ({ r, i })).sort((a, b) => RANK[a.r.state] - RANK[b.r.state] || a.i - b.i).map((x) => x.r);

/** Checks what this version needs in Odoo and says how to fix what's missing. Checking is read-only; a Fix button (administrators only) shows exactly what it will write and asks first. */
export function SetupCheckScreen() {
  const styles = useStyles();
  const { client, status } = useOdoo();
  const [results, setResults] = useState<CheckResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useRef(0);
  const [admin, setAdmin] = useState(false);
  /** The fix being looked at: what it will write, or what happened. */
  const [open, setOpen] = useState<{ id: string; plan?: FixPlan; message?: string; working?: boolean } | null>(null);

  const check = useCallback(async () => {
    const n = ++run.current;
    setBusy(true);
    const r = await runSetupCheck(client).catch((): CheckResult[] => [{ id: 'error', label: 'Odoo', state: 'missing', detail: "Couldn't reach Odoo.", fix: 'Check the signal and try again.' }]);
    if (n !== run.current) return;
    setResults(r);
    setBusy(false);
  }, [client]);

  useEffect(() => {
    let live = true;
    if (client) isOdooAdmin(client).then((a) => live && setAdmin(a));
    return () => {
      live = false;
    };
  }, [client]);

  const review = async (r: CheckResult) => {
    if (!client || !r.fixId) return;
    setOpen({ id: r.id, working: true });
    try {
      const plan = await planFix(client, r.fixId);
      setOpen({ id: r.id, plan, ...(plan.skip ? { message: plan.skip } : {}) });
    } catch (e) {
      setOpen({ id: r.id, message: e instanceof Error ? e.message : String(e) });
    }
  };

  const apply = async (plan: FixPlan, id: string) => {
    setOpen({ id, plan, working: true });
    try {
      const message = await plan.apply();
      setOpen({ id, message });
    } catch (e) {
      setOpen({ id, message: `Odoo said no: ${e instanceof Error ? e.message : String(e)}` });
    }
    await check();
  };

  useEffect(() => {
    if (status !== 'loading' && status !== 'signingIn') check();
  }, [status, check]);

  return (
    <View style={styles.stack} testID="setup-check">
      <Text style={styles.note}>What this version of the app needs in Odoo. Checking changes nothing in Odoo. A Fix button shows what it will write and asks first.</Text>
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
            {admin && r.fixId && r.state !== 'ok' ? (
              open?.id === r.id ? (
                <View style={styles.confirm} testID={`setup-${r.id}-confirm`}>
                  {open.working ? <Text style={styles.detail}>Working...</Text> : null}
                  {!open.working && open.plan && !open.message ? (
                    <>
                      <Text style={styles.label}>This will write in Odoo:</Text>
                      {open.plan.writes.map((w) => (
                        <Text key={w} style={styles.fix}>• {w}</Text>
                      ))}
                      <Action label="Do it" primary onPress={() => apply(open.plan!, r.id)} testID={`setup-${r.id}-do`} />
                      <Action label="Cancel" onPress={() => setOpen(null)} testID={`setup-${r.id}-cancel`} />
                    </>
                  ) : null}
                  {open.message ? (
                    <>
                      <Text style={styles.fix} testID={`setup-${r.id}-result`}>{open.message}</Text>
                      <Action label="OK" onPress={() => setOpen(null)} />
                    </>
                  ) : null}
                </View>
              ) : (
                <Action label="Fix" onPress={() => review(r)} disabled={busy} testID={`setup-${r.id}-fix`} />
              )
            ) : null}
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
  confirm: { gap: sp(8), marginTop: sp(6) },
  fix: { fontSize: fs(16), fontWeight: '600', color: colors.text },
}));
