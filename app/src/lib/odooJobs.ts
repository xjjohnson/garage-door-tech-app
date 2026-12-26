/**
 * Jobs made on the phone, kept in Odoo too: each becomes a Field Service
 * order (OCA fsm.order) or, without that app, a Project task. Its visit's
 * time goes to the order's scheduled start, and the order's time and worker,
 * as set by whoever dispatches, come back to the phone's visit. Kept free of
 * React; the client is passed in, so tests use a fake.
 */
import { createOnce } from './addonCreate';
import { addonHas } from './addonStatus';
import { vehicleVals } from './odooVehicle';
import type { OdooPartner } from './customerSync';
import type { CustomerFields } from './customers';
import { phoneKey } from './customers';
import type { Job, JobSteps, OdooSent } from './jobs';
import { addCallbackToInvoice, closeAsStage, jobPartsCost, linkOrderToJob, linkUnitsToJob, warrantyCostNote, linksOn, orderIdOf, stageToClose } from './jobLinks';
import { closeRefusal, closeRules } from './odooCloseRules';
import { routeNames } from './odooRoutes';
import type { OdooClient, OdooTask } from './odoo';
import { odooTime, toOdooTime, windowOf } from './odoo';
import { permitKey, pushPermit } from './permit';
import type { Appointment } from './schedule';
import { formatTime } from './schedule';
import { templateNamed, templateVals } from './fsmTemplates';
import { regionVals } from './odooRegion';
import { addressParts } from './geocode';

type Client = Pick<OdooClient, 'call' | 'session'>;

/** When this phone started sending its jobs to Odoo. Jobs saved before then go only when the tech picks them. */
export const JOBS_SINCE_KEY = 'odoo-jobs/since/v1';

/**
 * A job goes to Odoo once it has a customer's name: a job started from an
 * address alone waits, so Odoo doesn't get a contact named after the street
 * and then a second one when the customer is added.
 */
const sendable = (j: Job) => j.status === 'open' && !j.odooJob && !!j.customer.trim();

/** Whether the background sync sends this job: saved since sending started, or picked to send. */
export const shouldSend = (j: Job, since: number | null) => sendable(j) && since !== null && (j.savedAt >= since || j.sendToOdoo === true);

/** Open jobs from before sending started that the tech hasn't decided about yet. */
export const olderJobs = (jobs: Job[], since: number | null) => (since === null ? [] : jobs.filter((j) => sendable(j) && j.savedAt < since && j.sendToOdoo === undefined));

/** The line on the Odoo job that says which phone job it is, so a retry finds it instead of making another. */
export const jobMarker = (jobId: string) => `App job ${jobId}`;

/** The Odoo record a phone job is. */
export interface OdooJobRef {
  model: 'fsm.order' | 'project.task';
  id: number;
  /** Odoo's reference, "FSO00012" or the task name. */
  name: string;
}

export interface JobForOdoo {
  /** The phone's job id, written on the order (see jobMarker). */
  jobId: string;
  customer: string;
  address: string;
  phone: string;
  /** "Broken spring", "Tune-up"... */
  what: string;
  notes: string;
}

/** What Odoo says about a job's visit now. */
export interface OdooJobState {
  id: number;
  start?: number;
  minutes?: number;
  /** Arrival window in minutes; 0 when Odoo has none, unset when this Odoo can't say. */
  windowMinutes?: number;
  /** The worker (OCA) or user (tasks) it's given to; 0 when nobody. */
  personId: number;
  done: boolean;
  /** Where Odoo puts the job in the worker's day (Sequence); unset when this Odoo can't say. */
  seq?: number;
  /** The named route of the job's day route (Field Service Route), when it has one. */
  route?: string;
  /** Deleted in Odoo: the phone's copy of the job goes too. */
  deleted?: true;
}

/** Odoo's answer when a record was deleted ("Record does not exist or has been deleted."). */
const isDeleted = (e: unknown) => e instanceof Error && /does not exist or has been deleted/i.test(e.message);

/**
 * Reads records, telling apart the ones deleted in Odoo. Odoo's read leaves a
 * deleted record out of its answer (some versions refuse the whole read
 * instead, so then each is read on its own). Any other error (no access, no
 * signal) is thrown, so nothing is taken for deleted.
 */
async function readExisting(c: Pick<OdooClient, 'call'>, model: string, ids: number[], fields: string[]): Promise<{ rows: Record<string, unknown>[]; deleted: number[] }> {
  // Which records still exist: a search never errors for a missing id (and leaves out archived ones), so it
  // settles "deleted" whichever way this Odoo's read treats a missing record. Any other error is thrown.
  const have = new Set((await c.call(model, 'search', [[['id', 'in', ids]]])) as number[]);
  const alive = ids.filter((id) => have.has(id));
  let rows: Record<string, unknown>[] = [];
  if (alive.length) {
    try {
      rows = (await c.call(model, 'read', [alive], { fields })) as Record<string, unknown>[];
    } catch (e) {
      if (!isDeleted(e)) throw e;
      // Deleted between the two calls: read them one by one.
      for (const id of alive) {
        try {
          rows.push(...((await c.call(model, 'read', [[id]], { fields })) as Record<string, unknown>[]));
        } catch (e2) {
          if (!isDeleted(e2)) throw e2;
        }
      }
    }
  }
  const got = new Set(rows.map((r) => r.id));
  return { rows, deleted: ids.filter((id) => !got.has(id)) };
}

/** The visit's Odoo id for a job sent to Odoo: phone visits take the Odoo job's id, as Odoo's own jobs do. */
export const visitId = (ref: Pick<OdooJobRef, 'id'>) => `odoo-${ref.id}`;

const has = (c: Client, f: string) => c.session.fields.includes(f);

/** Whether this Odoo has somewhere to keep jobs. */
export const canSendJobs = (c: Client) => c.session.kind === 'oca' || c.session.kind === 'task';

export const squashStreet = (t: string) => t.toLowerCase().replace(/\b(street|st|road|rd|drive|dr|avenue|ave|boulevard|blvd|lane|ln|court|ct|circle|cir|cr)\b\.?/g, '').replace(/[^a-z0-9]/g, '');

/**
 * The Field Service location for a job: one per house (Justin, Nov 13). The
 * customer's location at this street if Odoo has one, otherwise a new one
 * named by the street, so a property manager's houses each get their own
 * and repeat visits reuse it. With no address, the customer's first location.
 */
export async function locationFor(c: Client, partnerId: number, job: Pick<JobForOdoo, 'customer' | 'address'>): Promise<number> {
  const theirs = (await c.call('fsm.location', 'search_read', [['|', ['partner_id', '=', partnerId], ['owner_id', '=', partnerId]]], { fields: ['name', 'street'], limit: 200 })) as { id: number; name?: unknown; street?: unknown }[];
  const at = addressParts(job.address.trim());
  const key = squashStreet(at.street);
  if (!key) {
    if (theirs[0]) return theirs[0].id;
  } else {
    const same = theirs.find((l) => [l.street, l.name].some((v) => typeof v === 'string' && squashStreet(v.split(',')[0]) === key));
    if (same) return same.id;
  }
  const name = at.street || job.customer.trim() || 'Customer';
  return (await c.call('fsm.location', 'create', [{ name, owner_id: partnerId, ...(at.street ? { street: at.street } : {}), ...(at.city ? { city: at.city } : {}), ...(at.zip ? { zip: at.zip } : {}), ...(at.street ? await regionVals(c, job.address) : {}) }])) as number;
}

const visitVals = (c: Client, visit: Pick<Appointment, 'start' | 'minutes' | 'windowMinutes'> | undefined): Record<string, unknown> => {
  if (!visit) return {};
  if (c.session.kind === 'oca') {
    return {
      ...(has(c, 'scheduled_date_start') ? { scheduled_date_start: toOdooTime(visit.start) } : {}),
      ...(has(c, 'scheduled_duration') ? { scheduled_duration: visit.minutes / 60 } : {}),
      // The arrival window the customer was given: Odoo's Earliest and Latest Request Date.
      ...(visit.windowMinutes && visit.windowMinutes > 0 && has(c, 'request_early') && has(c, 'request_late') ? { request_early: toOdooTime(visit.start), request_late: toOdooTime(visit.start + visit.windowMinutes * 60_000) } : {}),
    };
  }
  return has(c, 'planned_date_begin') ? { planned_date_begin: toOdooTime(visit.start) } : {};
};

/** Odoo's job description is a rich-text (HTML) field: line breaks must be paragraphs or they all run together on one line. */
export const descriptionHtml = (text: string): string =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
    .join('');

const describe = (job: JobForOdoo) => [job.what, job.notes.trim(), jobMarker(job.jobId)].filter(Boolean).join('\n');

/**
 * Makes the Odoo job for a phone job. A job with a booked visit is given to
 * this user (it's on their schedule) when they're a worker; one without stays
 * unassigned, for whoever dispatches.
 */
export async function createOdooJob(c: Client, partnerId: number, job: JobForOdoo, visit?: Pick<Appointment, 'start' | 'minutes' | 'windowMinutes' | 'techId'>): Promise<OdooJobRef> {
  const s = c.session;
  const found = await findOdooJob(c, job.jobId);
  if (found) return found;
  if (s.kind === 'oca') {
    const location_id = await locationFor(c, partnerId, job);
    const template = await templateNamed(c, job.what);
    const vals: Record<string, unknown> = { location_id, ...(template ? templateVals(c, template, !!visit) : {}), ...visitVals(c, visit) };
    if (has(c, 'description') && describe(job)) vals.description = descriptionHtml(describe(job));
    // The worker dispatch picked, else the person booking it.
    const who = visit?.techId || s.me;
    if (visit && who) {
      vals.person_id = who;
      Object.assign(vals, await vehicleVals(c, who));
    }
    // With the add-on, the phone's own job id is the request id, so a resend after a lost reply finds the first job instead of making a second.
    const id = addonHas('request_ids') ? await createOnce(c, 'fsm.order', job.jobId, vals) : ((await c.call('fsm.order', 'create', [vals])) as number);
    const [row] = (await c.call('fsm.order', 'read', [[id]], { fields: ['name'] })) as { name?: string }[];
    return { model: 'fsm.order', id, name: row?.name || `#${id}` };
  }
  if (s.kind === 'task') {
    const name = [job.what || 'Job', job.customer].filter(Boolean).join(' · ');
    const vals: Record<string, unknown> = { name, partner_id: partnerId, ...visitVals(c, visit) };
    if (has(c, 'description')) vals.description = descriptionHtml([job.notes.trim(), jobMarker(job.jobId)].filter(Boolean).join('\n'));
    if (s.fsm) {
      const [project] = (await c.call('project.project', 'search', [[['is_fsm', '=', true]]], { limit: 1 })) as number[];
      if (project) vals.project_id = project;
    }
    if (visit) vals[s.assignField] = s.assignField === 'user_ids' ? [[6, 0, [s.uid]]] : s.uid;
    const id = (await c.call('project.task', 'create', [vals])) as number;
    return { model: 'project.task', id, name };
  }
  throw new Error('Odoo has no Field Service or Project app to keep jobs in.');
}

/** The Odoo job already made for a phone job, found by its marker line; none when Odoo has no description to search. */
export async function findOdooJob(c: Client, jobId: string): Promise<OdooJobRef | undefined> {
  const model = c.session.kind === 'oca' ? 'fsm.order' : c.session.kind === 'task' ? 'project.task' : null;
  if (!model || !has(c, 'description')) return undefined;
  const rows = (await c.call(model, 'search_read', [[['description', 'ilike', jobMarker(jobId)]]], { fields: ['name'], limit: 1 })) as { id: number; name?: string }[];
  return rows[0] ? { model, id: rows[0].id, name: rows[0].name || `#${rows[0].id}` } : undefined;
}

/**
 * The Odoo contact for a job with no customer record on the phone: one with
 * the same phone number, then one with exactly the same name, before making a new one.
 */
export async function partnerFor(c: Pick<OdooClient, 'partners' | 'createPartner'>, f: CustomerFields, known?: Promise<OdooPartner[]>): Promise<number> {
  const all = await (known ?? c.partners());
  const phone = phoneKey(f.phone);
  const name = f.name.trim().toLowerCase();
  const match = (phone.length >= 7 ? all.find((p) => phoneKey(p.phone) === phone) : undefined) ?? (name ? all.find((p) => p.name.trim().toLowerCase() === name) : undefined);
  return match ? match.id : c.createPartner(f);
}

/**
 * Saves the customer's signature on the job itself (the Field Service order's own signature picture), so Odoo's
 * job screen shows it and "require a signature to complete" is satisfied. Best effort: nothing happens for a
 * task fallback, or an Odoo whose orders have no such field, and a failure never blocks the quote signature.
 */
export async function sendJobSignature(c: Pick<OdooClient, 'call'>, ref: Pick<OdooJobRef, 'model' | 'id'> | undefined, png: string, signer?: { name?: string; at?: number }): Promise<boolean> {
  if (!ref || ref.model !== 'fsm.order' || !png) return false;
  try {
    const fields = (await c.call('fsm.order', 'fields_get', [['signature', 'signed_by', 'signed_on']], { attributes: ['type'] })) as Record<string, unknown>;
    if (!fields || !('signature' in fields)) return false;
    const vals: Record<string, unknown> = { signature: png };
    // Who signed and when, next to the picture, where this Odoo has those fields.
    if ('signed_by' in fields && signer?.name?.trim()) vals.signed_by = signer.name.trim();
    if ('signed_on' in fields && signer?.at) vals.signed_on = toOdooTime(signer.at);
    await c.call('fsm.order', 'write', [[ref.id], vals]);
    return true;
  } catch {
    return false;
  }
}

/** Sends a changed visit time to the Odoo job. */
export async function writeVisit(c: Client, ref: OdooJobRef, visit: Pick<Appointment, 'start' | 'minutes' | 'windowMinutes' | 'techId'>): Promise<void> {
  const vals = visitVals(c, visit);
  // Only when dispatch picked someone; otherwise whoever has the job keeps it.
  if (c.session.kind === 'oca' && visit.techId) vals.person_id = visit.techId;
  // Choosing "no window" on this visit takes the window off the order too, so it doesn't come back when Odoo is read.
  if (c.session.kind === 'oca' && visit.windowMinutes === 0 && has(c, 'request_early') && has(c, 'request_late')) Object.assign(vals, { request_early: false, request_late: false });
  if (Object.keys(vals).length) await c.call(ref.model, 'write', [[ref.id], vals]);
}

const unitsKey = (u: { id: number }[]) => u.map((x) => x.id).sort((a, b) => a - b).join(',');

/** What a job made in Odoo has been told so far, for one made just now. */
export const sentAtCreate = (notes: string): OdooSent => ({ notes, steps: {}, done: false });

const STEP_NOTE: Record<keyof JobSteps, string> = { onMyWayAt: 'On my way', arrivedAt: 'Arrived', workDoneAt: 'Work done' };

/** True when the phone has changes to the job that its Odoo order hasn't been told. */
export function jobChanged(job: Pick<Job, 'notes' | 'steps' | 'status' | 'odooJob' | 'odooSent'> & Partial<Pick<Job, 'ticket' | 'odooOrder' | 'earlierJob' | 'units' | 'savedAt' | 'permit'>>): boolean {
  if (!job.odooJob) return false;
  const sent = job.odooSent;
  if (!sent) return true;
  const steps = job.steps ?? {};
  const orderId = job.savedAt !== undefined && linksOn({ savedAt: job.savedAt }) && job.odooJob.model === 'fsm.order' ? orderIdOf(job) : undefined;
  if (orderId !== undefined && orderId !== sent.order) return true;
  if (job.earlierJob && job.savedAt !== undefined && linksOn({ savedAt: job.savedAt }) && job.earlierJob.id !== sent.earlier) return true;
  if (job.units?.length && job.savedAt !== undefined && linksOn({ savedAt: job.savedAt }) && unitsKey(job.units) !== sent.units) return true;
  if (job.permit && permitKey(job.permit) !== sent.permit) return true;
  return sent.notes !== job.notes || sent.done !== (job.status === 'done') || (Object.keys(STEP_NOTE) as (keyof JobSteps)[]).some((k) => steps[k] !== sent.steps[k]);
}

/**
 * Tells the job's Odoo order what changed on the phone since it was made:
 * the notes (the order's description), each step as a note in its chatter
 * (Arrived and Work done also fill the order's actual start and end), and
 * Close job, which completes the order the way Odoo's own button does. A
 * job with nothing recorded (sent before this release, or opened from Odoo)
 * sends nothing: its state now is taken as Odoo's, and later changes go.
 * Returns what Odoo now knows.
 */
export async function pushJobChanges(
  c: Client & { markDone?: (id: number) => Promise<void> },
  job: Pick<Job, 'id' | 'notes' | 'steps' | 'status' | 'what' | 'odooJob' | 'odooSent'> & Partial<Pick<Job, 'summaryTitle' | 'summaryDetail' | 'ticket' | 'odooOrder' | 'earlierJob' | 'units' | 'savedAt' | 'permit'>>,
  /** Called with what Odoo knows after each part goes through, so a later failure doesn't send the earlier parts again. */
  progress?: (sent: OdooSent) => void,
): Promise<OdooSent> {
  const ref = job.odooJob!;
  // Nothing recorded (sent before this release, or opened from Odoo): what the phone
  // has now counts as already in Odoo, so only changes from here on go out.
  if (!job.odooSent) return baseline(job);
  const sent = job.odooSent;
  const steps = job.steps ?? {};
  const next: OdooSent = { notes: sent.notes, steps: { ...sent.steps }, done: sent.done, ...(sent.order !== undefined ? { order: sent.order } : {}), ...(sent.earlier !== undefined ? { earlier: sent.earlier } : {}), ...(sent.units !== undefined ? { units: sent.units } : {}), ...(sent.permit !== undefined ? { permit: sent.permit } : {}) };
  const linking = job.savedAt !== undefined && linksOn({ savedAt: job.savedAt });
  // The quotation goes on the job, so Odoo lists the job on it and the invoice can list the job.
  const orderId = linking && ref.model === 'fsm.order' ? orderIdOf(job) : undefined;
  if (orderId !== undefined && orderId !== sent.order) {
    if (await linkOrderToJob(c, ref, orderId)) {
      next.order = orderId;
      progress?.({ ...next, steps: { ...next.steps } });
    }
  }
  // The equipment a callback is about goes on the job's Equipments list.
  if (linking && job.units?.length && unitsKey(job.units) !== sent.units) {
    if (await linkUnitsToJob(c, ref, job.units)) {
      next.units = unitsKey(job.units);
      progress?.({ ...next, steps: { ...next.steps } });
    }
  }
  // A warranty callback says which job it is about, in both jobs' notes.
  if (linking && job.earlierJob && job.earlierJob.id !== sent.earlier) {
    await note(c, ref, `Warranty callback for ${job.earlierJob.name} (from the app)`);
    await note(c, { model: 'fsm.order', id: job.earlierJob.id, name: job.earlierJob.name }, `Callback booked: ${ref.name} (from the app)`);
    next.earlier = job.earlierJob.id;
    progress?.({ ...next, steps: { ...next.steps } });
  }
  // The permit and city inspection go to the order as a note and a to-do.
  if (job.permit && permitKey(job.permit) !== sent.permit) {
    await pushPermit(c, ref, job.id, job.permit);
    next.permit = permitKey(job.permit);
    progress?.({ ...next, steps: { ...next.steps } });
  }
  if (job.notes !== sent.notes) {
    if (has(c, 'description')) {
      const build = (notes: string) => (ref.model === 'fsm.order' ? describe({ what: job.what ?? '', notes, jobId: job.id } as JobForOdoo) : [notes.trim(), jobMarker(job.id)].filter(Boolean).join('\n'));
      // Someone may have changed the description in Odoo since the phone last sent it. Then the phone's
      // notes go in the order's chatter instead, and Odoo's text stays as it is.
      if (await odooEditedNotes(c, ref, build(sent.notes))) {
        await note(c, ref, `Notes from the app, not written over the description because it was changed in Odoo:\n${job.notes.trim() || '(emptied on the phone)'}`);
      } else {
        await c.call(ref.model, 'write', [[ref.id], { description: descriptionHtml(build(job.notes)) }]);
      }
    }
    next.notes = job.notes;
    progress?.({ ...next, steps: { ...next.steps } });
  }
  for (const k of Object.keys(STEP_NOTE) as (keyof JobSteps)[]) {
    const at = steps[k];
    if (at === sent.steps[k]) continue;
    if (at !== undefined) {
      const vals: Record<string, unknown> = {};
      if (ref.model === 'fsm.order' && k === 'arrivedAt' && has(c, 'date_start')) vals.date_start = toOdooTime(at);
      if (ref.model === 'fsm.order' && k === 'workDoneAt' && has(c, 'date_end')) vals.date_end = toOdooTime(at);
      if (Object.keys(vals).length) await c.call(ref.model, 'write', [[ref.id], vals]);
      await note(c, ref, `${STEP_NOTE[k]} at ${formatTime(at)} (from the app)`);
      next.steps[k] = at;
    } else {
      await note(c, ref, `${STEP_NOTE[k]} undone (from the app)`);
      delete next.steps[k];
    }
    progress?.({ ...next, steps: { ...next.steps } });
  }
  const done = job.status === 'done';
  if (done !== sent.done) {
    progress?.({ ...next, steps: { ...next.steps } });
    if (done && c.markDone) {
      // The work summary also goes in the order's Resolution box, where this Odoo has one. Best effort.
      const summary = [job.summaryTitle, job.summaryDetail].map((x) => (x ?? '').trim()).filter(Boolean).join('\n');
      if (summary && ref.model === 'fsm.order' && has(c, 'resolution')) await c.call(ref.model, 'write', [[ref.id], { resolution: summary }]).catch(() => undefined);
      const [state] = await readJobStates(c, ref.model, [ref.id]);
      if (state && !state.done && !state.deleted) {
        try {
          const stage = ref.model === 'fsm.order' ? await stageToClose(c, { savedAt: job.savedAt ?? 0, ticket: job.ticket, odooOrder: job.odooOrder, earlierJob: job.earlierJob }) : 'Completed';
          if (stage === 'Completed') await c.markDone(ref.id);
          else {
            await closeAsStage(c, ref, stage, Date.now());
            if (stage === 'Warranty' && job.earlierJob) {
              await addCallbackToInvoice(c, ref.id, job.earlierJob);
              const cost = await jobPartsCost(c, ref.id);
              if (cost !== undefined) {
                const text = warrantyCostNote(ref.name, job.earlierJob.name, cost);
                await note(c, ref, text.onCallback);
                await note(c, { model: 'fsm.order', id: job.earlierJob.id, name: job.earlierJob.name }, text.onEarlier);
              }
            }
          }
        } catch (e) {
          // Odoo said no (a required field is empty, or the order can't be completed). Keep what did go through, show why.
          const why = e instanceof Error ? e.message : String(e);
          const labels = await requiredLabels(c);
          progress?.({ ...next, steps: { ...next.steps }, closeNeeds: closeRefusal(why, labels) });
          throw e;
        }
      }
    }
    if (!done) {
      // Reopened on the phone: Odoo's job is opened again too, or the next sync would read it as closed and flip it back.
      await reopenInOdoo(c, ref);
      await note(c, ref, 'Job reopened on the phone (from the app)');
    }
    next.done = done;
  }
  return next;
}

/** Moves a closed job back to its first open stage (Odoo's own order), or clears Done on an older task. Does nothing when it isn't closed. */
export async function reopenInOdoo(c: Client, ref: OdooJobRef): Promise<void> {
  if (ref.model !== 'fsm.order') {
    if (has(c, 'fsm_done')) await c.call(ref.model, 'write', [[ref.id], { fsm_done: false }]);
    return;
  }
  const [state] = await readJobStates(c, ref.model, [ref.id]);
  if (!state || state.deleted || !state.done) return;
  const open = (await c.call('fsm.stage', 'search', [[['stage_type', '=', 'order'], ['is_closed', '=', false]]], { order: 'sequence asc, id asc', limit: 1 })) as number[];
  if (!open[0]) throw new Error('Odoo has no open stage to move this job back to. Reopen it in Odoo.');
  await c.call(ref.model, 'write', [[ref.id], { stage_id: open[0], ...(has(c, 'date_end') ? { date_end: false } : {}) }]);
}

const plain = (t: unknown) => (typeof t === 'string' ? t.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() : '');

/** True when the order's description in Odoo is no longer what the phone last sent (and isn't empty). A read that fails counts as no. */
export async function odooEditedNotes(c: Client, ref: OdooJobRef, lastSent: string): Promise<boolean> {
  try {
    const [row] = (await c.call(ref.model, 'read', [[ref.id]], { fields: ['description'] })) as { description?: unknown }[];
    if (!row || !('description' in row)) return false;
    const now = plain(row.description);
    return now !== '' && now !== plain(lastSent);
  } catch {
    return false;
  }
}

/** Field name to label for the fields Odoo requires to close a job; none when this Odoo has no such list. */
async function requiredLabels(c: Client): Promise<Record<string, string>> {
  const rules = await closeRules(c);
  return Object.fromEntries((rules?.fields ?? []).map((f) => [f.name, f.label]));
}

/** The job as it is now, taken as what Odoo already has. */
export const baseline = (job: Pick<Job, 'notes' | 'steps' | 'status'>): OdooSent => ({ notes: job.notes, steps: { ...(job.steps ?? {}) }, done: job.status === 'done' });

/** A note in the order's chatter. Odoo without chatter on the model just doesn't get one. */
async function note(c: Client, ref: OdooJobRef, body: string): Promise<void> {
  try {
    await c.call(ref.model, 'message_post', [[ref.id]], { body, message_type: 'comment', subtype_xmlid: 'mail.mt_note' });
  } catch {
    // No chatter here: the step's time still went to the order when it has a field for it.
  }
}

/** Reads the time, worker and done state of Odoo jobs. Ones that are gone are left out. */
export async function readJobStates(c: Client, model: OdooJobRef['model'], ids: number[]): Promise<OdooJobState[]> {
  if (ids.length === 0) return [];
  const s = c.session;
  if (model === 'fsm.order') {
    const fields = ['person_id', ...['scheduled_date_start', 'scheduled_duration', 'stage_id', 'request_early', 'request_late', 'sequence', 'dayroute_id'].filter((f) => has(c, f))];
    const { rows, deleted } = await readExisting(c, 'fsm.order', ids, fields);
    const names = await routeNames(c, rows.flatMap((r) => (Array.isArray(r.dayroute_id) ? [r.dayroute_id[0] as number] : [])));
    const closed = s.closedStage ? await closedStages(c) : new Set<number>();
    return [...gone(deleted), ...rows.map((r) => ({
      id: r.id as number,
      ...(odooTime(r.scheduled_date_start) !== undefined ? { start: odooTime(r.scheduled_date_start) } : {}),
      ...(typeof r.scheduled_duration === 'number' && r.scheduled_duration > 0 ? { minutes: Math.round(r.scheduled_duration * 60) } : {}),
      ...(windowOf(r) !== undefined ? { windowMinutes: windowOf(r) } : {}),
      ...(typeof r.sequence === 'number' ? { seq: r.sequence } : {}),
      ...(Array.isArray(r.dayroute_id) && names.has(r.dayroute_id[0] as number) ? { route: names.get(r.dayroute_id[0] as number) } : {}),
      personId: Array.isArray(r.person_id) ? (r.person_id[0] as number) : 0,
      done: Array.isArray(r.stage_id) && closed.has(r.stage_id[0] as number),
    }))];
  }
  const fields = [s.assignField, ...['planned_date_begin', 'fsm_done'].filter((f) => has(c, f))];
  const { rows, deleted } = await readExisting(c, 'project.task', ids, fields);
  return [...gone(deleted), ...rows.map((r) => {
    const who = r[s.assignField];
    // user_ids is a list of ids; user_id is [id, name] or false.
    const ids = s.assignField === 'user_ids' && Array.isArray(who) ? (who as number[]) : Array.isArray(who) ? [who[0] as number] : [];
    return {
      id: r.id as number,
      ...(odooTime(r.planned_date_begin) !== undefined ? { start: odooTime(r.planned_date_begin) } : {}),
      personId: ids.includes(s.uid) ? s.uid : (ids[0] ?? 0),
      done: r.fsm_done === true,
    };
  })];
}

const gone = (ids: number[]): OdooJobState[] => ids.map((id) => ({ id, personId: 0, done: false, deleted: true }));

async function closedStages(c: Client): Promise<Set<number>> {
  const ids = (await c.call('fsm.stage', 'search', [[['is_closed', '=', true]]])) as number[];
  return new Set(ids);
}

/** Who "me" is for the jobs model: the worker for OCA, the user for tasks. */
export const myId = (c: Client) => (c.session.kind === 'oca' ? c.session.me : c.session.uid);

/**
 * What the phone's visit should become after Odoo was read: its time and
 * length from Odoo, gone from this phone when the job went to someone else,
 * done when Odoo closed it. Null when nothing changes.
 */
export function applyState(visit: Appointment | undefined, state: OdooJobState, me: number, now: number): { keep: Appointment | null } | null {
  if (!visit) return null;
  if (state.personId && me && state.personId !== me) return { keep: null };
  const next: Appointment = {
    ...visit,
    ...(state.start !== undefined ? { start: state.start } : {}),
    ...(state.minutes ? { minutes: state.minutes } : {}),
    ...(state.windowMinutes !== undefined ? { windowMinutes: state.windowMinutes || undefined } : {}),
    ...(state.done && visit.status === 'booked' ? { status: 'done' as const } : {}),
    ...(state.seq !== undefined ? { odooSeq: state.seq } : {}),
    // The route name follows Odoo: a job taken off its route loses the label.
    ...(state.seq !== undefined || state.route !== undefined ? { routeName: state.route } : {}),
  };
  if (next.routeName === undefined) delete next.routeName;
  if (next.start === visit.start && next.minutes === visit.minutes && next.status === visit.status && (next.windowMinutes ?? 0) === (visit.windowMinutes ?? 0) && next.odooSeq === visit.odooSeq && next.routeName === visit.routeName) return null;
  return { keep: { ...next, updatedAt: now, syncedAt: now } };
}

export function parseJobRef(v: unknown): OdooJobRef | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>;
  return (r.model === 'fsm.order' || r.model === 'project.task') && typeof r.id === 'number' ? { model: r.model, id: r.id, name: typeof r.name === 'string' ? r.name : `#${r.id}` } : undefined;
}

/**
 * Booked visits whose job isn't on the phone any more (it was deleted here,
 * or its order was deleted in Odoo): they'd sit on the schedule for good,
 * since nothing else owns them. Visits with no job at all are left alone.
 */
export function orphanVisits(visits: Pick<Appointment, 'id' | 'jobId' | 'status'>[], jobs: Pick<Job, 'id'>[]): string[] {
  const have = new Set(jobs.map((j) => j.id));
  return visits.filter((v) => v.status === 'booked' && v.jobId && !have.has(v.jobId)).map((v) => v.id);
}

/** Notes without the app's own bookkeeping: the "--- Johnsons app ---" block (equipment markers) and "App job" lines. */
export function cleanNotes(notes: string): string {
  return notes
    .replace(/--- Johnsons app ---[\s\S]*?(?:--- end ---|$)/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('App job ') && !/^--- (Johnsons app|end) ---$/.test(l) && !l.startsWith('johnsons-equipment:'))
    .join('\n');
}

/** What a job in Odoo is for, from its notes: the first real line, else its reference. */
export function whatOf(t: Pick<OdooTask, 'name' | 'notes'>): string {
  return cleanNotes(t.notes).split('\n')[0] || t.name;
}

/**
 * The schedule from Odoo: each open job given to me with a time becomes a
 * visit (or moves the one there), and a visit pulled from Odoo whose job is
 * no longer mine and open goes. Visits changed on the phone and not yet sent
 * are left alone, and so are Odoo jobs the phone already has a job for
 * (`linked`, by Odoo id), which the job sync moves itself.
 */
export function pullSchedule(visits: Appointment[], mine: OdooTask[], linked: Set<number>, now: number): { add: Appointment[]; drop: string[] } {
  const add: Appointment[] = [];
  const drop: string[] = [];
  const ids = new Set(mine.map((t) => visitId(t)));
  for (const t of mine) {
    if (t.start === undefined || linked.has(t.id)) continue;
    const v = visits.find((a) => a.id === visitId(t));
    if (v && v.updatedAt > (v.syncedAt ?? 0)) continue;
    const next: Appointment = {
      ...(v ?? { createdAt: now, status: 'booked' as const }),
      id: visitId(t),
      start: t.start,
      minutes: t.minutes ?? v?.minutes ?? 60,
      ...(t.windowMinutes !== undefined ? { windowMinutes: t.windowMinutes || undefined } : {}),
      ...(t.customerId ? { partnerId: t.customerId } : {}),
      name: t.customer || v?.name || t.name,
      address: t.address || v?.address || '',
      phone: t.phone || v?.phone || '',
      what: cleanNotes(v?.what ?? '').split('\n')[0] || whatOf(t),
      odooName: t.name,
      updatedAt: now,
      syncedAt: now,
    };
    if (v && v.start === next.start && v.minutes === next.minutes && (v.windowMinutes ?? 0) === (next.windowMinutes ?? 0) && v.name === next.name && v.address === next.address && v.phone === next.phone && v.what === next.what && v.odooName === next.odooName && v.partnerId === next.partnerId) continue;
    add.push(next);
  }
  for (const v of visits) {
    if (!/^odoo-\d+$/.test(v.id) || ids.has(v.id) || v.status !== 'booked') continue;
    if (v.jobId || v.updatedAt > (v.syncedAt ?? 0)) continue;
    drop.push(v.id);
  }
  return { add, drop };
}
