import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '../components/AppText';
import { importPreview, runImport, type ImportItem } from '../lib/odooImport';
import type { OdooClient } from '../lib/odoo';
import { makeStyles } from '../lib/makeStyles';
import { colors, touch, type, bw, fs, rad, sp } from '../theme';

/**
 * Management > Import: sets up records Odoo is missing from what the app
 * already knows. Shows a count first, asks before writing, and skips anything
 * that already exists, so it is safe to run twice. Customers, jobs and other
 * phone data are never written here.
 */
export function ImportTab({ client, canEdit }: { client: OdooClient; canEdit: boolean }) {
  const styles = useStyles();
  const [items, setItems] = useState<ImportItem[] | null>(null);
  const [err, setErr] = useState('');
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Record<string, string>>({});
  const load = useCallback(() => {
    importPreview(client).then(
      (r) => {
        setItems(r);
        setErr('');
      },
      (e) => setErr(`Couldn't read Odoo: ${e instanceof Error ? e.message : String(e)}`),
    );
  }, [client]);
  useEffect(load, [load]);

  const go = async (it: ImportItem) => {
    setBusy(true);
    setAsking(null);
    try {
      const r = await runImport(client, it.id);
      const text = `Made ${r.made}${r.skipped ? `, ${r.skipped} already there` : ''}.${r.failed.length ? ` Not made: ${r.failed.join(', ')}.` : ''}`;
      setMsg((m) => ({ ...m, [it.id]: text }));
    } catch (e) {
      setMsg((m) => ({ ...m, [it.id]: `Not made: ${e instanceof Error ? e.message : String(e)}` }));
    } finally {
      setBusy(false);
      load();
    }
  };

  return (
    <View style={styles.stack} testID="manage-import">
      <Text style={styles.note}>Sets up what Odoo is missing from what this app already knows. Nothing is written until you confirm, and running it again skips what is already there. Customers and jobs are never touched.</Text>
      {err ? <Text style={styles.warn}>{err}</Text> : null}
      {items === null && !err ? <Text style={styles.note}>Reading Odoo...</Text> : null}
      {items?.map((it) => (
        <View key={it.id} style={styles.card} testID={`manage-import-${it.id}`}>
          <Text style={styles.title}>{it.label}</Text>
          <Text style={styles.note}>{it.detail}</Text>
          <Text style={styles.count} testID={`manage-import-${it.id}-count`}>
            {it.problem ? it.problem : it.missing === 0 ? 'Nothing to make. Odoo already has them all.' : `${it.missing} to make: ${it.names.join(', ')}`}
          </Text>
          {msg[it.id] ? <Text style={styles.note} testID={`manage-import-${it.id}-msg`}>{msg[it.id]}</Text> : null}
          {canEdit && !it.problem && it.missing > 0 ? (
            asking === it.id ? (
              <View style={styles.stack}>
                <Text style={styles.note}>Make {it.missing} in Odoo now?</Text>
                <Pressable onPress={() => go(it)} disabled={busy} accessibilityRole="button" testID={`manage-import-${it.id}-yes`} style={styles.btn}>
                  <Text style={styles.btnText}>Yes, make {it.missing}</Text>
                </Pressable>
                <Pressable onPress={() => setAsking(null)} accessibilityRole="button" testID={`manage-import-${it.id}-no`} style={styles.ghost}>
                  <Text style={styles.ghostText}>Cancel</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable onPress={() => setAsking(it.id)} disabled={busy} accessibilityRole="button" testID={`manage-import-${it.id}-go`} style={styles.btn}>
                <Text style={styles.btnText}>Import {it.missing}</Text>
              </Pressable>
            )
          ) : null}
        </View>
      ))}
      {!canEdit ? <Text style={styles.note}>Only the owner can import.</Text> : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(12) },
  card: { gap: sp(8), backgroundColor: colors.card, borderRadius: rad(14), borderWidth: bw(1), borderColor: colors.line, padding: sp(14) },
  title: { fontSize: type.body, fontWeight: '800', color: colors.text },
  note: { fontSize: fs(16), color: colors.muted, lineHeight: fs(22) },
  warn: { fontSize: fs(16), color: colors.stop, lineHeight: fs(22) },
  count: { fontSize: fs(16), color: colors.text, fontWeight: '700', lineHeight: fs(22) },
  btn: { minHeight: touch.min, borderRadius: rad(14), backgroundColor: colors.selected, alignItems: 'center', justifyContent: 'center', padding: sp(14) },
  btnText: { fontSize: type.body, fontWeight: '800', color: colors.onSelected },
  ghost: { minHeight: touch.min, alignItems: 'center', justifyContent: 'center' },
  ghostText: { fontSize: type.body, fontWeight: '700', color: colors.muted },
}));
