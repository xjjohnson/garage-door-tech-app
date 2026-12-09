import { useEffect, useState } from 'react';
import { Text } from './AppText';
import { DocTerm, fetchDocTerm } from '../lib/odooTerms';
import { useOdoo } from '../lib/useOdoo';
import { colors, fs } from '../theme';

/** "Payment terms: Net 30 · due 2026-12-30" for a quote or invoice already in Odoo. Hidden when Odoo has none. */
export function DocTermLine({ model, id, kind, testID }: { model: 'sale.order' | 'account.move'; id: number; kind: 'quote' | 'invoice'; testID?: string }) {
  const { client } = useOdoo();
  const [t, setT] = useState<DocTerm | null>(null);
  useEffect(() => {
    if (!client) return;
    let alive = true;
    fetchDocTerm(client, model, id).then((v) => alive && setT(v));
    return () => {
      alive = false;
    };
  }, [client, model, id]);
  if (!t) return null;
  const parts = [t.term ? `Payment terms: ${t.term}` : '', t.due ? `${kind === 'quote' ? 'valid until' : 'due'} ${t.due}` : ''].filter(Boolean);
  return (
    <Text style={{ fontSize: fs(15), color: colors.muted }} testID={testID}>
      {parts.join(' · ')}
    </Text>
  );
}
