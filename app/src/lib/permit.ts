/**
 * The permit and city inspection on an electrical job. Panel, service, EV
 * charger and generator work usually needs a permit and an inspection, and
 * some jobs are pulled by the customer or the general contractor, so the card
 * has a switch for who pulls it. Kept on the job on the phone (so it works
 * offline) and written to the job's Odoo order as a chatter note and, when an
 * inspection date is set, a to-do on that order. Kept free of React.
 */
import { todoType } from './odooFollowUps';
import type { OdooClient } from './odoo';

type Caller = Pick<OdooClient, 'call' | 'session'>;

export type PermitWho = 'us' | 'other' | 'none';
export type PermitResult = '' | 'passed' | 'failed' | 'corrections';

export interface Permit {
  who: PermitWho;
  number: string;
  /** "2026-12-30": when the permit was filed. */
  filed: string;
  /** "2026-12-30": the city inspection date. */
  inspect: string;
  result: PermitResult;
  notes: string;
}

export const WHO_LABEL: Record<PermitWho, string> = { us: 'We pull it', other: 'Customer or GC pulls it', none: 'No permit needed' };
export const RESULT_LABEL: Record<Exclude<PermitResult, ''>, string> = { passed: 'Passed', failed: 'Failed', corrections: 'Needs corrections' };

export const EMPTY_PERMIT: Permit = { who: 'us', number: '', filed: '', inspect: '', result: '', notes: '' };

const str = (v: unknown) => (typeof v === 'string' ? v : '');
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

export function parsePermit(v: unknown): Permit | undefined {
  const r = v as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return undefined;
  const who: PermitWho = r.who === 'other' || r.who === 'none' ? r.who : 'us';
  const result: PermitResult = r.result === 'passed' || r.result === 'failed' || r.result === 'corrections' ? r.result : '';
  return { who, number: str(r.number), filed: str(r.filed), inspect: str(r.inspect), result, notes: str(r.notes) };
}

/** What Odoo was told, as a short key: a changed permit sends again. */
export const permitKey = (p: Permit): string => JSON.stringify([p.who, p.number.trim(), p.filed, p.inspect, p.result, p.notes.trim()]);

/** Whether this kind of job usually needs a permit: a hint, never a rule. */
export const usuallyNeedsPermit = (what: string | undefined): boolean => /panel|service|meter|ev charger|generator|transfer switch|sub-?panel|rewire/i.test(what ?? '');

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The line written to the order's chatter. */
export function permitNote(p: Permit): string {
  const parts = [WHO_LABEL[p.who]];
  if (p.who !== 'none') {
    if (p.number.trim()) parts.push(`permit ${esc(p.number.trim())}`);
    if (p.filed) parts.push(`filed ${p.filed}`);
    if (p.inspect) parts.push(`inspection ${p.inspect}`);
    if (p.result) parts.push(RESULT_LABEL[p.result].toLowerCase());
    if (p.notes.trim()) parts.push(esc(p.notes.trim()));
  }
  return `Permit: ${parts.join(', ')} (from the app)`;
}

const marker = (jobId: string) => `johnsons-permit:${jobId}`;

/**
 * Writes the permit to the order: a chatter note, and a "City inspection"
 * to-do on the inspection date (moved when the date changes, completed when
 * the inspection passed). The note always goes; the to-do is best effort.
 */
export async function pushPermit(c: Caller, ref: { model: string; id: number }, jobId: string, p: Permit): Promise<void> {
  await c.call(ref.model, 'message_post', [[ref.id]], { body: permitNote(p), message_type: 'comment', subtype_xmlid: 'mail.mt_note' }).catch(() => undefined);
  if (ref.model !== 'fsm.order' || p.who === 'none') return;
  try {
    const found = (await c.call('mail.activity', 'search', [[['res_model', '=', ref.model], ['res_id', '=', ref.id], ['note', 'ilike', marker(jobId)]]], { limit: 1 })) as number[];
    if (!isDate(p.inspect)) return;
    if (found[0] && p.result === 'passed') {
      await c.call('mail.activity', 'action_done', [[found[0]]]);
    } else if (found[0]) {
      await c.call('mail.activity', 'write', [[found[0]], { date_deadline: p.inspect }]);
    } else if (p.result !== 'passed') {
      const [model] = (await c.call('ir.model', 'search', [[['model', '=', ref.model]]], { limit: 1 })) as number[];
      if (!model) return;
      const type = await todoType(c);
      await c.call('mail.activity', 'create', [
        {
          res_model_id: model,
          res_id: ref.id,
          summary: 'City inspection',
          note: `<p>${p.number.trim() ? `Permit ${esc(p.number.trim())}` : 'Permit inspection'}</p><p><small>${marker(jobId)}</small></p>`,
          date_deadline: p.inspect,
          user_id: c.session.uid,
          ...(type ? { activity_type_id: type } : {}),
        },
      ]);
    }
  } catch {
    // The note is in Odoo; the to-do is a convenience.
  }
}

