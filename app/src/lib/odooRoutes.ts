/**
 * Day routes (OCA Field Service Route, fieldservice_route). Odoo groups a
 * worker's jobs for a day into a day route and keeps their order in each
 * job's Sequence (the office drags them in Odoo). The phone reads that order
 * for Today and, from the phone, can move a stop up or down. It never creates
 * or changes routes or day routes. Without the app, or when every Sequence is
 * the default, Today stays in start-time order. Kept free of React.
 */
import type { OdooClient } from './odoo';
import { DEFAULT_SEQUENCE } from './schedule';

type Client = Pick<OdooClient, 'call' | 'session'>;

/** Whether this Odoo has day routes: jobs carry a day route. */
export const hasDayRoutes = (c: Pick<OdooClient, 'session'>): boolean => c.session.kind === 'oca' && c.session.fields.includes('dayroute_id');

/** Whether jobs here have a Sequence to put them in order (every Field Service Odoo does). */
export const hasSequence = (c: Pick<OdooClient, 'session'>): boolean => c.session.kind === 'oca' && c.session.fields.includes('sequence');

/** The named route of each day route, by day route id. Day routes with no named route are left out. A failed read is no names. */
export async function routeNames(c: Client, dayRouteIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const ids = [...new Set(dayRouteIds)];
  if (!ids.length) return out;
  try {
    const rows = (await c.call('fsm.route.dayroute', 'read', [ids], { fields: ['route_id'] })) as { id: number; route_id?: unknown }[];
    for (const r of rows) if (Array.isArray(r.route_id) && typeof r.route_id[1] === 'string' && r.route_id[1]) out.set(r.id, r.route_id[1]);
  } catch {
    // The route name is only a label.
  }
  return out;
}

/**
 * Sequences that put these jobs (Odoo ids, in the wanted order) one after
 * another: 10, 20, 30... Only jobs whose Sequence changes are returned, so a
 * job already in place is not written.
 */
export function resequence(ids: number[], current: Map<number, number | undefined>): Map<number, number> {
  const out = new Map<number, number>();
  ids.forEach((id, i) => {
    const want = (i + 1) * DEFAULT_SEQUENCE;
    if ((current.get(id) ?? DEFAULT_SEQUENCE) !== want) out.set(id, want);
  });
  return out;
}

/** Moves one stop of the day up (-1) or down (+1) in the list of Odoo job ids, or null at the end of the list. */
export function moved(ids: number[], id: number, by: -1 | 1): number[] | null {
  const i = ids.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** Writes the new Sequences to Odoo, one write per changed job. Throws Odoo's message when a write is refused. */
export async function writeSequences(c: Client, seqs: Map<number, number>): Promise<void> {
  for (const [id, sequence] of seqs) await c.call('fsm.order', 'write', [[id], { sequence }]);
}
