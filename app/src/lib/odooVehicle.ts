/**
 * The Vehicle on an Odoo job (OCA Field Service Vehicles). The app fills it
 * from the assigned tech's own truck, only when that is clear: their Default
 * Vehicle, else the one vehicle that lists them as its driver, else the one vehicle named for them. No truck, or two, leaves it as it is.
 * Kept free of React.
 */
import type { OdooClient } from './odoo';

type Caller = Pick<OdooClient, 'call' | 'session'>;

/** The vehicle field to write for this tech, or nothing. Never throws: the Vehicle is a nice-to-have on the job. */
export async function vehicleVals(c: Caller, personId: number | undefined): Promise<Record<string, unknown>> {
  if (!personId || c.session.kind !== 'oca' || !c.session.fields.includes('vehicle_id')) return {};
  try {
    // OCA Field Service Vehicles: the worker's Default Vehicle first.
    const [p] = (await c.call('fsm.person', 'read', [[personId]], { fields: ['vehicle_id'] })) as { vehicle_id?: unknown }[];
    const v = Array.isArray(p?.vehicle_id) ? p!.vehicle_id[0] : p?.vehicle_id;
    if (typeof v === 'number') return { vehicle_id: v };
  } catch {
    // This Odoo's worker has no Default Vehicle field: look for a truck that lists them as its driver.
  }
  try {
    const rows = (await c.call('fsm.vehicle', 'search', [[['person_id', '=', personId]]], { limit: 2 })) as number[];
    if (rows.length === 1) return { vehicle_id: rows[0] };
    if (rows.length > 1) return {};
  } catch {
    return {};
  }
  // Nobody is set as a vehicle's driver: a vehicle named for the tech ("Truck - Administrator") is theirs, when exactly one is.
  try {
    const [p] = (await c.call('fsm.person', 'read', [[personId]], { fields: ['name'] })) as { name?: unknown }[];
    const name = typeof p?.name === 'string' ? p.name.trim() : '';
    if (!name) return {};
    const rows = (await c.call('fsm.vehicle', 'search', [[['name', 'ilike', name]]], { limit: 2 })) as number[];
    return rows.length === 1 ? { vehicle_id: rows[0] } : {};
  } catch {
    return {};
  }
}
