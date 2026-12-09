import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Text } from '../../components/AppText';
import { Action } from '../../components/Buttons';
import { Page } from '../../components/Page';
import { useCustomers } from '../../lib/useCustomers';
import { useOdooIfAny } from '../../lib/useOdoo';
import { CustomerScreen } from '../../screens/CustomerScreen';
import { colors, type } from '../../theme';

/** /customer/<id>: one customer and their jobs. */
export default function CustomerRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { customers, loaded, add, apply } = useCustomers();
  const router = useRouter();
  const odoo = useOdooIfAny();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const customer = customers.find((c) => c.id === id) ?? customers.find((c) => c.odooId !== undefined && String(c.odooId) === id);
  const odooId = /^\d+$/.test(id ?? '') ? Number(id) : 0;
  // A link made from an Odoo number: bring that contact onto the phone.
  const load = async () => {
    if (!odoo?.client) return;
    setBusy(true);
    setErr('');
    try {
      const [r] = (await odoo.client.call('res.partner', 'read', [[odooId]], { fields: ['name', 'phone', 'email', 'street', 'city', 'zip'] })) as Record<string, unknown>[];
      if (!r) throw new Error('Odoo has no contact with that number.');
      const s = (v: unknown) => (typeof v === 'string' ? v : '');
      const made = add({ name: s(r.name), phone: s(r.phone), email: s(r.email), address: [s(r.street), [s(r.city), s(r.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', '), notes: '' });
      apply((prev) => prev.map((c) => (c.id === made.id ? { ...c, odooId } : c)));
      router.replace({ pathname: '/customer/[id]', params: { id: made.id } });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page title="Customer" testID="customer-page">
      {customer ? (
        <CustomerScreen customer={customer} />
      ) : loaded ? (
        <>
          <Text style={{ fontSize: type.body, color: colors.text }}>That customer isn't saved on this phone{odooId ? ' yet' : ' any more'}.</Text>
          {odooId && odoo?.client ? <Action label={busy ? 'Loading...' : 'Load from Odoo'} primary disabled={busy} onPress={load} testID="customer-load-odoo" /> : null}
          {err ? <Text style={{ fontSize: type.body, color: colors.stop }}>{err}</Text> : null}
        </>
      ) : null}
    </Page>
  );
}
