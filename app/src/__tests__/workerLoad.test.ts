import { busyAt, lanesOf, loadLine, suggestWorker } from '../lib/workerLoad';
import { createOdooJob, writeVisit } from '../lib/odooJobs';
import { parseSchedule } from '../lib/schedule';
import type { OdooTask, OdooUser } from '../lib/odoo';

const H = 3_600_000;
const day = new Date(2026, 11, 7).getTime();
const w = (id: number, name: string): OdooUser => ({ id, name, login: '' });
const job = (id: number, who: number, h: number, mins = 60): OdooTask => ({ id, name: `J${id}`, assignees: [who], start: day + h * H, minutes: mins } as unknown as OdooTask);

describe('worker load for the booking sheet', () => {
  const techs = [w(1, 'Ann'), w(2, 'Bo')];
  const lanes = lanesOf(techs, [job(10, 1, 9), job(11, 1, 13)]);
  it('says who is free and who is busy at the picked time', () => {
    expect(busyAt(lanes, 1, day + 9.5 * H, 60)).toBe(true);
    expect(busyAt(lanes, 2, day + 9.5 * H, 60)).toBe(false);
    expect(loadLine(lanes, 2, false, false)).toBe('Free all day · 0 jobs');
    expect(loadLine(lanes, 1, true, false)).toBe('Busy at that time · 2 jobs');
    expect(loadLine(lanes, 1, false, false)).toMatch(/^Free after .+ · 2 jobs$/);
  });
  it('suggests the free worker with the fewest jobs', () => {
    expect(suggestWorker(techs, lanes, (id) => busyAt(lanes, id, day + 9.5 * H, 60))).toBe(2);
  });
});

describe('a visit goes to the worker dispatch picked', () => {
  const client = (calls: { model: string; method: string; args: unknown[] }[]) =>
    ({
      session: { kind: 'oca', me: 5, uid: 1, fields: ['scheduled_date_start', 'scheduled_duration', 'description'], closedStage: 0 },
      call: async (model: string, method: string, args: unknown[]) => {
        calls.push({ model, method, args });
        if (method === 'create') return 70;
        if (method === 'read') return [{ name: 'FO70' }];
        if (method === 'search' || method === 'search_read') return [];
        return true;
      },
    }) as never;
  it('puts the picked worker on a new order, else the person booking', async () => {
    const calls: { model: string; method: string; args: unknown[] }[] = [];
    await createOdooJob(client(calls), 1, { jobId: 'j1', customer: 'Pat', address: '', phone: '', what: '', notes: '' }, { start: day + 9 * H, minutes: 60, techId: 8 });
    expect((calls.find((c) => c.model === 'fsm.order' && c.method === 'create')!.args[0] as Record<string, unknown>).person_id).toBe(8);
    const other: typeof calls = [];
    await createOdooJob(client(other), 1, { jobId: 'j2', customer: 'Pat', address: '', phone: '', what: '', notes: '' }, { start: day + 9 * H, minutes: 60 });
    expect((other.find((c) => c.model === 'fsm.order' && c.method === 'create')!.args[0] as Record<string, unknown>).person_id).toBe(5);
  });
  it('moves a booked visit to the picked worker only when one was picked', async () => {
    const calls: { model: string; method: string; args: unknown[] }[] = [];
    await writeVisit(client(calls), { model: 'fsm.order', id: 3, name: 'FO3' }, { start: day + 9 * H, minutes: 60, techId: 8 });
    expect((calls.find((c) => c.method === 'write')!.args[1] as Record<string, unknown>).person_id).toBe(8);
    const none: typeof calls = [];
    await writeVisit(client(none), { model: 'fsm.order', id: 3, name: 'FO3' }, { start: day + 9 * H, minutes: 60 });
    expect('person_id' in (none.find((c) => c.method === 'write')!.args[1] as Record<string, unknown>)).toBe(false);
  });
  it('keeps the picked worker when visits are saved and read back', () => {
    const [a] = parseSchedule(JSON.stringify([{ id: 'a1', start: day, minutes: 60, name: 'Pat', techId: 8 }]));
    expect(a.techId).toBe(8);
  });
});
