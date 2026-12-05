/**
 * What Odoo needs before it will complete a job (OCA Field Service Stage
 * Validation, fieldservice_stage_validation). The office picks the fields on
 * the closing stage in Odoo; Odoo then refuses to complete an order with any of
 * them empty. The phone shows that list before Close job and Odoo's reason
 * when it refuses. Without the app, nothing here does anything and Close job
 * works as it always did. Kept free of React.
 */
import type { OdooClient } from './odoo';

type Client = Pick<OdooClient, 'call' | 'session'>;

export interface RequiredField {
  /** Odoo's field name on the order, such as "date_end". */
  name: string;
  /** What the office sees, such as "Actual End". */
  label: string;
}

export interface CloseRules {
  stage: string;
  fields: RequiredField[];
}

/**
 * The fields required to complete a job: those on the first closed job stage
 * (Completed comes before Cancelled). Null when this Odoo doesn't have the app
 * or can't be read; an empty list when the app is there and nothing is required.
 */
export async function closeRules(c: Client): Promise<CloseRules | null> {
  if (c.session.kind !== 'oca') return null;
  try {
    const have = (await c.call('fsm.stage', 'fields_get', [], { attributes: ['type'] })) as Record<string, unknown>;
    if (!have || !('validate_field_ids' in have)) return null;
    const [stage] = (await c.call('fsm.stage', 'search_read', [[['stage_type', '=', 'order'], ['is_closed', '=', true]]], { fields: ['name', 'validate_field_ids'], order: 'sequence asc, id asc', limit: 1 })) as { name?: unknown; validate_field_ids?: unknown }[];
    if (!stage) return { stage: '', fields: [] };
    const ids = Array.isArray(stage.validate_field_ids) ? (stage.validate_field_ids as number[]) : [];
    const rows = ids.length ? ((await c.call('ir.model.fields', 'read', [ids], { fields: ['name', 'field_description'] })) as { name: string; field_description?: unknown }[]) : [];
    return { stage: typeof stage.name === 'string' ? stage.name : '', fields: rows.map((r) => ({ name: r.name, label: typeof r.field_description === 'string' && r.field_description ? r.field_description : r.name })) };
  } catch {
    return null;
  }
}

/** Odoo's own idea of empty: nothing, false, zero, no records. */
const empty = (v: unknown) => !v || (Array.isArray(v) && v.length === 0);

/** Which of the required fields this order has no value in yet, by label. */
export async function missingOnOrder(c: Client, orderId: number, rules: CloseRules): Promise<RequiredField[]> {
  if (!rules.fields.length) return [];
  const [row] = (await c.call('fsm.order', 'read', [[orderId]], { fields: rules.fields.map((f) => f.name) })) as Record<string, unknown>[];
  if (!row) return [];
  return rules.fields.filter((f) => empty(row[f.name]));
}

/**
 * Odoo's refusal, in plain words. "Cannot move to stage Completed until the
 * date_end field is set." becomes "Odoo needs Actual End before it can close
 * this job." Anything else is passed through as Odoo said it. `labels` maps a
 * field name to its label (from closeRules).
 */
export function closeRefusal(message: string, labels: Record<string, string> = {}): string {
  const m = /Cannot move to stage (.+?) until the (\S+) field is set/i.exec(message);
  if (!m) return message;
  return `Odoo needs ${labels[m[2]] ?? m[2]} before it can close this job.`;
}

/** True when Odoo refused because a required field is empty (so retrying changes nothing until it is filled in). */
export const isCloseRefusal = (message: string): boolean => /Cannot move to stage .+ until the \S+ field is set/i.test(message);
