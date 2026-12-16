import { useEffect, useMemo, useState } from 'react';
import { log } from './log';
import { AddressWork, fetchAddressWork } from './odooAddressWork';
import { useOdoo } from './useOdoo';

/** Invoices at each of a customer's addresses, read from Odoo (nothing while offline). */
export function useAddressWork(addressIds: number[]): Record<number, AddressWork> {
  const { status, client } = useOdoo();
  const [work, setWork] = useState<Record<number, AddressWork>>({});
  const key = addressIds.join(',');
  const ids = useMemo(() => addressIds, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (status !== 'signedIn' || !client || ids.length === 0) return;
    let alive = true;
    fetchAddressWork(client, ids)
      .then((w) => alive && setWork(w))
      .catch((e) => log.warn('odoo', `address work: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      alive = false;
    };
  }, [status, client, ids]);
  return work;
}
