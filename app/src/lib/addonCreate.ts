/** Records the phone makes once, by its own id (FS Crew add-on: fs_crew_create_once / fs_crew_find). Kept free of React. */
import type { OdooClient } from './odoo';
import type { OdooJobRef } from './odooJobs';

type Client = Pick<OdooClient, 'call'>;

/** Makes a record once for this app id (add-on). Returns its id, whether it was just made or already there. */
export async function createOnce(c: Client, model: 'fsm.order' | 'fsm.equipment', appId: string, vals: Record<string, unknown>): Promise<number> {
  const r = (await c.call(model, 'fs_crew_create_once', [appId, vals])) as { id?: unknown };
  if (typeof r?.id !== 'number') throw new Error('Odoo did not say which record it made.');
  return r.id;
}

export async function findByAppId(c: Client, model: 'fsm.order', appId: string): Promise<OdooJobRef | undefined> {
  try {
    const id = (await c.call(model, 'fs_crew_find', [appId])) as unknown;
    if (typeof id !== 'number') return undefined;
    const [row] = (await c.call(model, 'read', [[id]], { fields: ['name'] })) as { name?: string }[];
    return { model, id, name: row?.name || `#${id}` };
  } catch {
    return undefined;
  }
}

