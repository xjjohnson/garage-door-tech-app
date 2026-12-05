/** Records the phone makes once, by its own request id (FS Crew add-on: fs_crew.request.once). Kept free of React. */
import type { OdooClient } from './odoo';

type Client = Pick<OdooClient, 'call'>;

/**
 * Makes a record once for this request id. A resend with the same id (after a lost answer) returns the first record
 * and does nothing again. Normal Odoo rights apply. Returns the record's id, whether it was just made or already there.
 */
export async function createOnce(c: Client, model: 'fsm.order' | 'fsm.equipment' | 'sale.order' | 'account.move', requestId: string, vals: Record<string, unknown>): Promise<number> {
  const r = (await c.call('fs_crew.request.once', 'fs_crew_create_once', [requestId, model, vals])) as { id?: unknown };
  if (typeof r?.id !== 'number') throw new Error('Odoo did not say which record it made.');
  return r.id;
}
