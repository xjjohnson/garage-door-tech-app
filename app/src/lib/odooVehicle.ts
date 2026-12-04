/**
 * The Vehicle on an Odoo job (OCA Field Service Vehicles). The app fills it
 * from the assigned tech's own truck, only when that is clear: exactly one
 * vehicle lists them as its driver. No truck, or two, leaves it as it is.
 * Kept free of React.
 */
import { addonHas } from './addonStatus';
import type { OdooClient } from './odoo';

type Caller = Pick<OdooClient, 'call' | 'session'>;

/** The vehicle field to write for this tech, or nothing. Never throws: the Vehicle is a nice-to-have on the job. */
export async function vehicleVals(c: Caller, personId: number | undefined): Promise<Record<string, unknown>> {
  if (!personId || c.session.kind !== 'oca' || !c.session.fields.includes('vehicle_id')) return {};
  if (addonHas('truck')) {
    try {
      // The add-on's rule: the worker's Default Vehicle first, else a truck with that single driver, and it never guesses.
      const truck = (await c.call('fsm.person', 'fs_crew_truck_for_person', [personId])) as { id?: unknown } | false;
      return truck && typeof truck.id === 'number' ? { vehicle_id: truck.id } : {};
    } catch {
      // Fall through to the app's own search.
    }
  }
  try {
    const rows = (await c.call('fsm.vehicle', 'search', [[['person_id', '=', personId]]], { limit: 2 })) as number[];
    return rows.length === 1 ? { vehicle_id: rows[0] } : {};
  } catch {
    return {};
  }
}
