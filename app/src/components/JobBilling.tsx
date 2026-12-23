import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { NavRow } from './Buttons';
import { SectionTitle } from './controls';
import { fetchJobBilling } from '../lib/odooRecord';
import { formatMoney } from '../lib/prices';
import { useOdoo } from '../lib/useOdoo';

type Billing = Awaited<ReturnType<typeof fetchJobBilling>>;

/**
 * Every quotation and invoice Odoo has for this job, each with its status and
 * amount; tap one to open it. The phone's own invoice row stays above it, so
 * the invoice it mirrors is left out here. Signed in and online only.
 */
export function JobBilling({ fsmOrderId, skipInvoiceId }: { fsmOrderId: number; skipInvoiceId?: number }) {
  const { client } = useOdoo();
  const [data, setData] = useState<Billing | null>(null);
  useEffect(() => {
    if (!client || !fsmOrderId) return;
    let alive = true;
    fetchJobBilling(client, fsmOrderId).then((d) => alive && setData(d));
    return () => {
      alive = false;
    };
  }, [client, fsmOrderId]);
  if (!data) return null;
  const invoices = data.invoices.filter((i) => i.id !== skipInvoiceId);
  if (data.quotes.length + invoices.length === 0) return null;
  return (
    <View testID="job-billing">
      <SectionTitle>Billing in Odoo</SectionTitle>
      {data.quotes.map((q) => (
        <NavRow key={`q${q.id}`} label={`Quotation ${q.name}`} detail={`${q.status}${q.total ? ` · ${formatMoney(q.total)}` : ''}`} href={{ pathname: '/odoo-record/[kind]/[id]', params: { kind: 'quotations', id: String(q.id) } }} testID={`job-billing-quote-${q.id}`} />
      ))}
      {invoices.map((i) => (
        <NavRow key={`i${i.id}`} label={`Invoice ${i.name}`} detail={`${i.status}${i.total ? ` · ${formatMoney(i.total)}` : ''}`} href={{ pathname: '/odoo-record/[kind]/[id]', params: { kind: 'invoices', id: String(i.id) } }} testID={`job-billing-invoice-${i.id}`} />
      ))}
    </View>
  );
}
