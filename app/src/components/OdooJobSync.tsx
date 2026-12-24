/**
 * Keeps the phone's jobs and Odoo's Field Service orders in step, in the
 * background while signed in: new jobs go to Odoo (so they show on Jobs ›
 * Team), later note edits, steps and Close job go to the order, a visit
 * booked or moved on the phone moves the order, and an order
 * given a time or a worker in Odoo moves or removes the phone's visit. Every
 * open job given to me in Odoo with a time shows on the schedule, wherever it
 * was made. Runs
 * shortly after a change, when the app comes back, and every few minutes.
 * Renders nothing.
 */
import { useCallback, useEffect, useRef } from 'react';
import { namedAfterHouse } from '../lib/customers';
import { log } from '../lib/log';
import { onSyncNow } from '../lib/syncNow';
import { applyState, canSendJobs, createOdooJob, jobChanged, myId, orphanVisits, partnerFor, pullSchedule, pushJobChanges, readJobStates, sentAtCreate, shouldSend, visitId, writeVisit } from '../lib/odooJobs';
import { withContactLock } from '../lib/odooContactLock';
import { Appointment } from '../lib/schedule';
import { useAppForeground } from '../lib/useAppForeground';
import { useCustomers } from '../lib/useCustomers';
import { useJobs } from '../lib/useJobs';
import { useJobsSince } from '../lib/useJobsSince';
import { useOdoo } from '../lib/useOdoo';
import { useSchedule } from '../lib/useSchedule';

const EVERY_MS = 3 * 60_000;
const AFTER_CHANGE_MS = 4000;
/** A job Odoo refused isn't tried again for this long. */
const RETRY_MS = 10 * 60_000;
/** Jobs sent in one pass, so a phone full of old jobs doesn't hold Odoo up. */
const BATCH = 10;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function OdooJobSync({ now = Date.now }: { now?: () => number }) {
  const { status, client } = useOdoo();
  const jobsApi = useJobs();
  const schedule = useSchedule();
  const customersApi = useCustomers();
  const since = useJobsSince(now);
  const latest = useRef({ jobsApi, schedule, customersApi, since });
  latest.current = { jobsApi, schedule, customersApi, since };
  const running = useRef(false);
  const failed = useRef(new Map<string, number>());

  const online = status === 'signedIn' && !!client && canSendJobs(client) && jobsApi.loaded && schedule.loaded && since !== null;

  const pass = useCallback(async () => {
    if (!client || running.current) return;
    running.current = true;
    try {
      const { jobsApi: J, schedule: S, customersApi: C, since: from } = latest.current;
      const visits: Appointment[] = [...S.appointments];
      const bookedFor = (jobId: string) => visits.find((a) => a.jobId === jobId && a.status === 'booked');

      // 1. New jobs (and older ones the tech picked) become Odoo jobs.
      const toSend = J.jobs.filter((j) => shouldSend(j, from) && now() - (failed.current.get(j.id) ?? 0) > RETRY_MS).slice(0, BATCH);
      // Odoo jobs made in this pass: the phone's job owns their visit.
      const madeNow: number[] = [];
      for (const job of toSend) {
        // Started from a visit that came from Odoo: it's that Odoo job already.
        const fromOdoo = visits.find((a) => a.jobId === job.id && /^odoo-\d+$/.test(a.id));
        if (fromOdoo) {
          J.setOdooJob(job.id, { model: client.session.kind === 'oca' ? 'fsm.order' : 'project.task', id: Number(fromOdoo.id.slice(5)), name: fromOdoo.odooName || fromOdoo.what || fromOdoo.name });
          J.setOdooSent(job.id, sentAtCreate(job.notes));
          madeNow.push(Number(fromOdoo.id.slice(5)));
          continue;
        }
        try {
          // Wait until the job is linked to its customer on the phone (moments after it's saved), so the
          // contact made in Odoo is remembered on that customer and Customers' sync doesn't make a second one.
          const c = C.customers.find((x) => x.id === job.customerId);
          if (!c) continue;
          let partnerId = c.odooId;
          if (!partnerId) {
            // One at a time, with Odoo's contacts read fresh, so the customer sync or a visit made a moment ago isn't doubled.
            partnerId = await withContactLock(async () => partnerFor(client, c, client.partners()));
            C.apply((prev) => prev.map((x) => (x.id === c.id ? { ...x, odooId: partnerId, syncedAt: x.updatedAt } : x)));
          }
          const visit = bookedFor(job.id);
          const ref = await createOdooJob(client, partnerId, { jobId: job.id, customer: job.customer, address: job.address, phone: job.phone, what: job.what ?? '', notes: job.notes }, visit);
          J.setOdooJob(job.id, ref);
          J.setOdooSent(job.id, sentAtCreate(job.notes));
          madeNow.push(ref.id);
          if (visit) {
            const t = now();
            S.replace([visit.id], [{ ...visit, id: visitId(ref), updatedAt: t, syncedAt: t }]);
          }
          log.info('odoo', `job ${job.id} sent as ${ref.model} ${ref.id}`);
        } catch (e) {
          failed.current.set(job.id, now());
          log.warn('odoo', `job ${job.id} not sent: ${message(e)}`);
        }
      }

      // 2. Visits booked or moved on the phone for jobs already in Odoo.
      const fresh = latest.current;
      for (const job of fresh.jobsApi.jobs) {
        const ref = job.odooJob;
        if (!ref) continue;
        const v = fresh.schedule.appointments.find((a) => a.jobId === job.id && a.status === 'booked');
        if (!v) continue;
        const unsent = v.id !== visitId(ref) || v.updatedAt > (v.syncedAt ?? 0);
        if (!unsent) continue;
        // Odoo may refuse a time (a route that doesn't run that day, a full route): wait before asking again.
        if (now() - (failed.current.get(`visit:${v.id}`) ?? 0) <= RETRY_MS) continue;
        try {
          await writeVisit(client, ref, v);
          const t = now();
          if (v.id !== visitId(ref)) fresh.schedule.replace([v.id], [{ ...v, id: visitId(ref), updatedAt: t, syncedAt: t }]);
          else fresh.schedule.markSynced(v.id, v.updatedAt);
        } catch (e) {
          failed.current.set(`visit:${v.id}`, now());
          log.warn('odoo', `visit for job ${job.id} not sent: ${message(e)}`);
        }
      }

      // 2b. Notes, steps (On my way, Arrived, Work done) and Close job changed on the phone.
      for (const job of latest.current.jobsApi.jobs.filter((j) => !j.odooGone && jobChanged(j) && !madeNow.includes(j.odooJob!.id) && now() - (failed.current.get(`edit:${j.id}`) ?? 0) > RETRY_MS).slice(0, BATCH)) {
        try {
          latest.current.jobsApi.setOdooSent(job.id, await pushJobChanges(client, job, (sent) => latest.current.jobsApi.setOdooSent(job.id, sent)));
        } catch (e) {
          failed.current.set(`edit:${job.id}`, now());
          log.warn('odoo', `changes to job ${job.id} not sent: ${message(e)}`);
        }
      }

      // 3. What Odoo says now: the time and worker set by whoever dispatches.
      const sent = latest.current.jobsApi.jobs.filter((j) => j.odooJob && !j.odooGone && j.status === 'open');
      const model = sent[0]?.odooJob!.model;
      const states = model ? await readJobStates(client, model, sent.filter((j) => j.odooJob!.model === model).map((j) => j.odooJob!.id)) : [];
      const me = myId(client);
      const add: Appointment[] = [];
      const drop: string[] = [];
      const S2 = latest.current.schedule;
      for (const st of states) {
        const job = sent.find((j) => j.odooJob!.id === st.id)!;
        const id = `odoo-${st.id}`;
        const v = S2.appointments.find((a) => a.id === id);
        if (st.deleted && job.odooSent && jobChanged(job)) {
          // Deleted in Odoo, but the phone has changes that never went out: keep the job so they aren't lost, and say so on it.
          latest.current.jobsApi.markOdooGone(job.id);
          drop.push(...S2.appointments.filter((a) => a.id === id).map((a) => a.id));
          log.warn('odoo', `job ${job.id} kept: ${job.odooJob!.name} was deleted in Odoo, but it has changes not sent`);
          continue;
        }
        if (st.deleted) {
          // Deleted in Odoo: the phone's copy and its visits go too, so Today stops showing it.
          drop.push(...S2.appointments.filter((a) => a.id === id || a.jobId === job.id).map((a) => a.id));
          latest.current.jobsApi.remove(job.id);
          log.info('odoo', `job ${job.id} removed: ${job.odooJob!.name} was deleted in Odoo`);
          continue;
        }
        if (v && v.updatedAt > (v.syncedAt ?? 0)) continue; // the phone's change goes first, next pass
        if (!v) {
          // Given a time and given to me in Odoo: put it on my schedule.
          if (st.start !== undefined && (!st.personId || st.personId === me) && !st.done) {
            const t = now();
            add.push({ id, start: st.start, minutes: st.minutes ?? 60, ...(st.windowMinutes ? { windowMinutes: st.windowMinutes } : {}), jobId: job.id, ...(job.customerId ? { customerId: job.customerId } : {}), name: job.customer, address: job.address, phone: job.phone, what: job.what ?? '', status: 'booked', createdAt: t, updatedAt: t, syncedAt: t });
          }
          continue;
        }
        const next = applyState(v, st, me, now());
        if (!next) continue;
        if (next.keep) add.push(next.keep);
        else drop.push(v.id);
      }
      if (add.length || drop.length) S2.replace(drop, add);

      // 4. The rest of my schedule: every open job given to me in Odoo with a time.
      if (me) {
        const mine = await client.myTasks();
        // Jobs opened before 0.8.32 took the house's name as the customer's: put the customer's own name on them (on the phone only).
        for (const t of mine) {
          const j = latest.current.jobsApi.jobs.find((x) => x.odooJob?.id === t.id && namedAfterHouse(x, t));
          if (j) latest.current.jobsApi.setPartner(j.id, { partnerId: t.customerId!, customer: t.customer, phone: t.phone });
        }
        const linked = new Set([...latest.current.jobsApi.jobs.flatMap((j) => (j.odooJob ? [j.odooJob.id] : [])), ...madeNow]);
        const visits = S2.appointments.filter((a) => !drop.includes(a.id)).map((a) => add.find((x) => x.id === a.id) ?? a);
        const pulled = pullSchedule([...visits, ...add.filter((x) => !visits.some((a) => a.id === x.id))], mine, linked, now());
        if (pulled.add.length || pulled.drop.length) S2.replace(pulled.drop, pulled.add);
      }

      // 5. Visits left behind by a job that's gone from the phone.
      const left = orphanVisits(latest.current.schedule.appointments, latest.current.jobsApi.jobs);
      if (left.length) {
        latest.current.schedule.replace(left, []);
        log.warn('odoo', `${left.length} visit(s) removed: their job is gone`);
      }
    } catch (e) {
      log.warn('odoo', `job sync: ${message(e)}`);
    } finally {
      running.current = false;
    }
  }, [client, now]);

  useEffect(() => {
    if (!online) return;
    pass();
    const t = setInterval(pass, EVERY_MS);
    return () => clearInterval(t);
  }, [online, pass]);

  // Shortly after jobs or visits change on the phone.
  useEffect(() => {
    if (!online) return;
    const t = setTimeout(pass, AFTER_CHANGE_MS);
    return () => clearTimeout(t);
  }, [online, pass, jobsApi.jobs, schedule.appointments]);

  useAppForeground(() => {
    if (online) pass();
  });

  // Sync now: try every job again straight away, even ones Odoo refused a moment ago.
  useEffect(() => {
    if (!online) return;
    return onSyncNow(() => {
      failed.current.clear();
      return pass();
    });
  }, [online, pass]);

  return null;
}
