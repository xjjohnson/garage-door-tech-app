import { reopenInOdoo } from '../lib/odooJobs';

function fake(closed: boolean, fields = ['date_end', 'stage_id']) {
  const calls: [string, string, unknown[]][] = [];
  const c = {
    session: { fields, closedStage: true, uid: 1 },
    call: async (model: string, method: string, args: unknown[]) => {
      calls.push([model, method, args]);
      if (model === 'fsm.order' && method === 'search') return [9];
      if (model === 'fsm.order' && method === 'read') return [{ id: 9, stage_id: [5, 'Completed'] }];
      if (model === 'fsm.stage' && method === 'search') {
        const domain = args[0] as unknown[][];
        return domain.some((d) => d[0] === 'is_closed' && d[2] === true) ? (closed ? [5] : [6]) : [2];
      }
      return true;
    },
  };
  return { c: c as never, calls };
}

describe('reopening a job on the phone', () => {
  it('moves a closed order back to its first open stage', async () => {
    const f = fake(true);
    await reopenInOdoo(f.c, { model: 'fsm.order', id: 9, name: 'FO9' });
    const w = f.calls.find((x) => x[1] === 'write');
    expect(w?.[2]).toEqual([[9], { stage_id: 2, date_end: false }]);
  });
  it('leaves an order that is already open alone', async () => {
    const f = fake(false);
    await reopenInOdoo(f.c, { model: 'fsm.order', id: 9, name: 'FO9' });
    expect(f.calls.some((x) => x[1] === 'write')).toBe(false);
  });
});
