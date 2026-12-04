/**
 * How busy each worker is on one day, in words, for the sheets where dispatch
 * picks who a job goes to. Plain functions, no React.
 */
import type { OdooTask, OdooUser } from './odoo';
import { formatTime } from './schedule';

export interface Lane {
  w: OdooUser;
  jobs: OdooTask[];
  freeAt?: number;
}

export const jobEnd = (t: Pick<OdooTask, 'start' | 'minutes'>) => (t.start ?? 0) + (t.minutes ?? 60) * 60000;

/** Each worker with their jobs of the day in time order and when they are free after. */
export function lanesOf(techs: OdooUser[], dayJobs: OdooTask[]): Lane[] {
  return techs.map((w) => {
    const jobs = dayJobs.filter((t) => t.assignees.includes(w.id)).sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
    return { w, jobs, freeAt: jobs.length ? Math.max(...jobs.map(jobEnd)) : undefined };
  });
}

/** True when another of the worker's jobs overlaps the time being picked. */
export function busyAt(lanes: Lane[], workerId: number, when: number | undefined, minutes: number, ignoreId?: number): boolean {
  if (!when) return false;
  const lane = lanes.find((l) => l.w.id === workerId);
  return (lane?.jobs ?? []).some((j) => j.id !== ignoreId && (j.start ?? 0) < when + minutes * 60000 && jobEnd(j) > when);
}

/** The free worker with the fewest jobs that day. */
export function suggestWorker(techs: OdooUser[], lanes: Lane[], busy: (id: number) => boolean): number | undefined {
  return [...techs].filter((w) => !busy(w.id)).sort((a, b) => (lanes.find((l) => l.w.id === a.id)?.jobs.length ?? 0) - (lanes.find((l) => l.w.id === b.id)?.jobs.length ?? 0))[0]?.id;
}

/** "Free all day · 0 jobs", "Free after 2:00 PM · 2 jobs" or "Busy at that time · 1 job". */
export function loadLine(lanes: Lane[], workerId: number, busy: boolean, suggested: boolean): string {
  const l = lanes.find((x) => x.w.id === workerId);
  const n = l?.jobs.length ?? 0;
  const free = busy ? 'Busy at that time' : n === 0 || l?.freeAt === undefined ? 'Free all day' : `Free after ${formatTime(l.freeAt)}`;
  return `${free} · ${n} job${n === 1 ? '' : 's'}${suggested ? ' · suggested' : ''}`;
}
