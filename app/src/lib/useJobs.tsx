import AsyncStorage from '@react-native-async-storage/async-storage';
import type { OdooRef } from './odooSales';
import type { OdooJobRef } from './odooJobs';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { mergeJobs, MergeResult } from './backup';
import { Inspection, Repair } from './inspection';
import type { Permit } from './permit';
import { AcceptedQuote, cleanDetails, createJob, Job, JobDetails, JobInputs, JOBS_STORAGE_KEY, JobStatus, JobSteps, OdooSent, parseJobs } from './jobs';
import { EstimateSet } from './estimates';
import { EMPTY_TICKET, Ticket } from './ticket';
import { saveLocal } from './saveGuard';

interface JobsApi {
  jobs: Job[];
  loaded: boolean;
  add: (inputs: JobInputs, details: JobDetails, summary: { title: string; detail?: string }, extra?: { what?: string; customerId?: string; partnerId?: number; earlierJob?: { id: number; name: string }; units?: { id: number; name: string }[] }) => Job;
  /** Overwrites a saved job's inputs and answer with what's on the calculator now. */
  updateInputs: (id: string, inputs: JobInputs, summary: { title: string; detail?: string }) => void;
  updateDetails: (id: string, details: JobDetails) => void;
  setStatus: (id: string, status: JobStatus) => void;
  /** Records the option the customer picked, or clears it. */
  setAccepted: (id: string, accepted: AcceptedQuote | undefined) => void;
  remove: (id: string) => void;
  /** Adds a backup's jobs; when both have a job, the one changed last wins. Nothing is deleted. */
  restore: (incoming: Job[]) => MergeResult;
  /** Links jobs to customers (job id → customer id). Not counted as a change to the job. */
  linkCustomers: (links: Record<string, string>) => void;
  /** Copies a customer's new name and phone onto their jobs. */
  renameCustomer: (customerId: string, d: { customer: string; phone: string }) => void;
  /** Saves the job's inspection (or clears it). */
  setInspection: (id: string, inspection: Inspection | undefined) => void;
  setPermit: (id: string, permit: Permit | undefined) => void;
  /** Remembers the sales order made in Odoo for this job. */
  setOdooOrder: (id: string, order: OdooRef) => void;
  /** Notes that the quote signature (its id) is saved on the job's sales order in Odoo. */
  setQuoteSignatureSent: (id: string, signatureId: string) => void;
  setWorkSignatureSent: (id: string, signatureId: string) => void;
  setOdooJob: (id: string, ref: OdooJobRef) => void;
  /** Ties a job to its Odoo customer, with that customer's name and phone; the customer list links it next. Nothing is sent to Odoo. */
  setPartner: (id: string, p: { partnerId: number; customer: string; phone: string }) => void;
  /** Picks older jobs to send to Odoo (true) or keep on the phone (false). Not counted as a change to the job. */
  setSendToOdoo: (picks: Record<string, boolean>) => void;
  /** Saves the lines typed on the job's quote. */
  setQuoteLines: (id: string, lines: Repair[]) => void;
  /** Records a job hub step (On my way, Arrived, Work done), or clears it with undefined. */
  setStep: (id: string, step: keyof JobSteps, at: number | undefined) => void;
  /** Remembers what the job's Odoo order was last told. Not counted as a change to the job. */
  setOdooSent: (id: string, sent: OdooSent) => void;
  /** Marks a job whose Odoo order was deleted there while the phone still had changes: kept, not synced. */
  markOdooGone: (id: string) => void;
  /** Changes the job's ticket (src/lib/ticket.ts). */
  setTicket: (id: string, fn: (prev: Ticket) => Ticket) => void;
  /** Changes the job's estimates: the ticket being worked on and the others (src/lib/estimates.ts). */
  setEstimates: (id: string, fn: (prev: EstimateSet) => EstimateSet) => void;
}

const JobsContext = createContext<JobsApi | null>(null);

/**
 * Holds the saved jobs for the whole app and writes every change to the
 * phone (AsyncStorage). No network. If storage fails the jobs still work
 * until the app is closed.
 */
export function JobsProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loaded, setLoaded] = useState(false);
  const touched = useRef(false);

  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(JOBS_STORAGE_KEY)
      .then((raw) => {
        if (!alive) return;
        const saved = parseJobs(raw);
        // A job saved while loading is kept along with the stored ones.
        setJobs((now) => (touched.current ? [...now, ...saved.filter((s) => !now.some((n) => n.id === s.id))] : saved));
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!loaded && !touched.current) return;
    saveLocal(JOBS_STORAGE_KEY, 'jobs', JSON.stringify(jobs));
  }, [jobs, loaded]);

  const change = useCallback((fn: (prev: Job[]) => Job[]) => {
    touched.current = true;
    setJobs(fn);
  }, []);

  // Jobs marked Work done before this fix were left open (and so sat in New in Odoo). Close them, one job at
  // a time as the phone loads them; the normal sync then tells Odoo. Nothing is written in bulk.
  useEffect(() => {
    if (!loaded || !jobs.some((j) => j.status === 'open' && j.steps?.workDoneAt)) return;
    change((prev) => prev.map((j) => (j.status === 'open' && j.steps?.workDoneAt ? { ...j, status: 'done', updatedAt: Date.now() } : j)));
  }, [loaded, jobs, change]);

  const add = useCallback<JobsApi['add']>(
    (inputs, details, summary, extra) => {
      const made = createJob(inputs, details, summary, Date.now());
      const job: Job = { ...made, ...(extra?.what ? { what: extra.what } : {}), ...(extra?.customerId ? { customerId: extra.customerId } : {}), ...(extra?.partnerId ? { partnerId: extra.partnerId } : {}), ...(extra?.earlierJob ? { earlierJob: extra.earlierJob } : {}), ...(extra?.units?.length ? { units: extra.units } : {}) };
      change((prev) => [job, ...prev]);
      return job;
    },
    [change],
  );

  const updateInputs = useCallback<JobsApi['updateInputs']>(
    (id, inputs, summary) =>
      change((prev) =>
        prev.map((j) => (j.id === id ? ({ ...j, ...inputs, summaryTitle: summary.title, summaryDetail: summary.detail ?? '', updatedAt: Date.now() } as Job) : j)),
      ),
    [change],
  );

  const updateDetails = useCallback<JobsApi['updateDetails']>(
    (id, details) => change((prev) => prev.map((j) => (j.id === id ? { ...j, ...cleanDetails(details), updatedAt: Date.now() } : j))),
    [change],
  );

  const setStatus = useCallback<JobsApi['setStatus']>(
    (id, status) => change((prev) => prev.map((j) => (j.id === id ? { ...j, status, updatedAt: Date.now() } : j))),
    [change],
  );

  const setAccepted = useCallback<JobsApi['setAccepted']>(
    (id, accepted) =>
      change((prev) =>
        prev.map((j) => {
          if (j.id !== id) return j;
          const { accepted: _old, ...rest } = j;
          return (accepted ? { ...rest, accepted, updatedAt: Date.now() } : { ...rest, updatedAt: Date.now() }) as Job;
        }),
      ),
    [change],
  );

  const remove = useCallback<JobsApi['remove']>((id) => change((prev) => prev.filter((j) => j.id !== id)), [change]);

  const restore = useCallback<JobsApi['restore']>(
    (incoming) => {
      const result = mergeJobs(jobs, incoming);
      change((prev) => mergeJobs(prev, incoming).jobs);
      return result;
    },
    [jobs, change],
  );

  const linkCustomers = useCallback<JobsApi['linkCustomers']>(
    (links) => change((prev) => prev.map((j) => (links[j.id] && links[j.id] !== j.customerId ? { ...j, customerId: links[j.id] } : j))),
    [change],
  );

  const renameCustomer = useCallback<JobsApi['renameCustomer']>(
    (customerId, d) =>
      change((prev) =>
        prev.map((j) =>
          j.customerId === customerId && (j.customer !== d.customer || j.phone !== d.phone) ? { ...j, customer: d.customer, phone: d.phone, updatedAt: Date.now() } : j,
        ),
      ),
    [change],
  );

  const setInspection = useCallback<JobsApi['setInspection']>(
    (id, inspection) =>
      change((prev) =>
        prev.map((j) => {
          if (j.id !== id) return j;
          const { inspection: _old, ...rest } = j;
          return (inspection ? { ...rest, inspection, updatedAt: Date.now() } : { ...rest, updatedAt: Date.now() }) as Job;
        }),
      ),
    [change],
  );

  const setPermit = useCallback<JobsApi['setPermit']>(
    (id, permit) =>
      change((prev) =>
        prev.map((j) => {
          if (j.id !== id) return j;
          const { permit: _old, ...rest } = j;
          return (permit ? { ...rest, permit, updatedAt: Date.now() } : { ...rest, updatedAt: Date.now() }) as Job;
        }),
      ),
    [change],
  );

  const setSendToOdoo = useCallback<JobsApi['setSendToOdoo']>((picks) => change((prev) => prev.map((j) => (j.id in picks ? { ...j, sendToOdoo: picks[j.id] } : j))), [change]);

  const setQuoteLines = useCallback<JobsApi['setQuoteLines']>(
    (id, lines) =>
      change((prev) =>
        prev.map((j) => {
          if (j.id !== id) return j;
          const { quoteLines: _old, ...rest } = j;
          return (lines.length ? { ...rest, quoteLines: lines, updatedAt: Date.now() } : { ...rest, updatedAt: Date.now() }) as Job;
        }),
      ),
    [change],
  );

  const setOdooJob = useCallback<JobsApi['setOdooJob']>((id, odooJob) => change((prev) => prev.map((j) => (j.id === id ? { ...j, odooJob } : j))), [change]);
  const setPartner = useCallback<JobsApi['setPartner']>(
    (id, p) =>
      change((prev) =>
        prev.map((j) => {
          if (j.id !== id) return j;
          const { customerId: _old, ...rest } = j;
          return { ...rest, partnerId: p.partnerId, customer: p.customer, phone: j.phone || p.phone } as Job;
        }),
      ),
    [change],
  );
  const markOdooGone = useCallback<JobsApi['markOdooGone']>((id) => change((prev) => prev.map((j) => (j.id === id ? { ...j, odooGone: true as const } : j))), [change]);
  const setOdooSent = useCallback<JobsApi['setOdooSent']>((id, odooSent) => change((prev) => prev.map((j) => (j.id === id ? { ...j, odooSent } : j))), [change]);
  const setOdooOrder = useCallback<JobsApi['setOdooOrder']>((id, odooOrder) => change((prev) => prev.map((j) => (j.id === id ? { ...j, odooOrder } : j))), [change]);
  const setQuoteSignatureSent = useCallback<JobsApi['setQuoteSignatureSent']>((id, quoteSignatureSent) => change((prev) => prev.map((j) => (j.id === id ? { ...j, quoteSignatureSent } : j))), [change]);

  const setWorkSignatureSent = useCallback<JobsApi['setWorkSignatureSent']>((id, workSignatureSent) => change((prev) => prev.map((j) => (j.id === id ? { ...j, workSignatureSent } : j))), [change]);
  const setStep = useCallback<JobsApi['setStep']>(
    (id, step, at) =>
      change((prev) =>
        prev.map((j) => {
          if (j.id !== id) return j;
          const steps = { ...j.steps };
          if (at === undefined) delete steps[step];
          else steps[step] = at;
          const { steps: _old, ...rest } = j;
          // Work done closes the job (Odoo moves it to Completed on sync); undoing it reopens it.
          const status = step === 'workDoneAt' ? (at === undefined ? (j.status === 'done' ? 'open' : j.status) : 'done') : j.status;
          return (Object.keys(steps).length ? { ...rest, status, steps, updatedAt: Date.now() } : { ...rest, status, updatedAt: Date.now() }) as Job;
        }),
      ),
    [change],
  );

  const setTicket = useCallback<JobsApi['setTicket']>(
    (id, fn) => change((prev) => prev.map((j) => (j.id === id ? ({ ...j, ticket: fn(j.ticket ?? EMPTY_TICKET), updatedAt: Date.now() } as Job) : j))),
    [change],
  );

  const setEstimates = useCallback<JobsApi['setEstimates']>(
    (id, fn) =>
      change((prev) =>
        prev.map((j) => {
          if (j.id !== id) return j;
          const next = fn({ ticket: j.ticket ?? EMPTY_TICKET, others: j.estimates ?? [] });
          const { estimates: _old, ...rest } = j;
          return { ...rest, ticket: next.ticket, ...(next.others.length ? { estimates: next.others } : {}), updatedAt: Date.now() } as Job;
        }),
      ),
    [change],
  );

  const api = useMemo(
    () => ({ jobs, loaded, add, updateInputs, updateDetails, setStatus, setAccepted, remove, restore, linkCustomers, renameCustomer, setInspection, setPermit, setOdooOrder, setQuoteSignatureSent, setWorkSignatureSent, setOdooJob, setPartner, setQuoteLines, setSendToOdoo, setStep, setTicket, setEstimates, setOdooSent, markOdooGone }),
    [jobs, loaded, add, updateInputs, updateDetails, setStatus, setAccepted, remove, restore, linkCustomers, renameCustomer, setInspection, setPermit, setOdooOrder, setQuoteSignatureSent, setWorkSignatureSent, setOdooJob, setPartner, setQuoteLines, setSendToOdoo, setStep, setTicket, setEstimates, setOdooSent, markOdooGone],
  );
  return <JobsContext.Provider value={api}>{children}</JobsContext.Provider>;
}

/** The saved jobs, or none where there is no JobsProvider (some tests and screens render without one). */
export function useJobsList(): Job[] {
  return useContext(JobsContext)?.jobs ?? NO_JOBS;
}
const NO_JOBS: Job[] = [];

export function useJobs(): JobsApi {
  const api = useContext(JobsContext);
  if (!api) throw new Error('useJobs needs a JobsProvider above it');
  return api;
}
