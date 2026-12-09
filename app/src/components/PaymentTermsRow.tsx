import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from './AppText';
import { ChipOption, ChipRow } from './controls';
import { fetchPartnerTerm, fetchTerms, PaymentTerm, setPartnerTerm } from '../lib/odooTerms';
import { useOwner } from '../lib/useDepartments';
import { useOdoo } from '../lib/useOdoo';
import { colors, fs, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

/** The customer's payment terms from Odoo's Invoicing app. Everyone sees it; a manager picks from Odoo's own list. Hidden without Invoicing. */
export function PaymentTermsRow({ partnerId }: { partnerId: number }) {
  const styles = useStyles();
  const { client } = useOdoo();
  const { owner } = useOwner();
  const [term, setTerm] = useState<PaymentTerm | null | undefined>(undefined);
  const [terms, setTerms] = useState<PaymentTerm[]>([]);
  const [err, setErr] = useState('');
  const invoicing = !!client?.session.apps.invoicing;
  useEffect(() => {
    if (!client || !invoicing) return;
    let alive = true;
    fetchPartnerTerm(client, partnerId).then((t) => alive && setTerm(t));
    if (owner) fetchTerms(client).then((l) => alive && setTerms(l));
    return () => {
      alive = false;
    };
  }, [client, invoicing, partnerId, owner]);
  if (!client || !invoicing || term === undefined) return null;
  const options: ChipOption<string>[] = [{ label: 'Not set', value: '0' }, ...terms.map((t) => ({ label: t.name, value: String(t.id) }))];
  return (
    <View style={styles.box} testID="customer-terms">
      <Text style={styles.label}>{`Payment terms: ${term?.name ?? 'Not set'}`}</Text>
      {owner && terms.length > 0 ? (
        <ChipRow
          options={options}
          value={String(term?.id ?? 0)}
          onChange={(v) => {
            const id = Number(v);
            setErr('');
            setPartnerTerm(client, partnerId, id || null)
              .then(() => setTerm(terms.find((t) => t.id === id) ?? null))
              .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
          }}
          scroll
          testID="customer-terms-chips"
        />
      ) : null}
      {err ? <Text style={styles.note}>Not saved: {err}</Text> : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  box: { gap: sp(6) },
  label: { fontSize: fs(16), fontWeight: '700', color: colors.muted },
  note: { fontSize: fs(15), color: colors.muted },
}));
