import { addCallbackToInvoice, closeAsStage, coverText, fetchEarlierJobs, linkOrderToJob, linksOn, stageToClose } from '../lib/jobLinks';
import { jobChanged, pushJobChanges } from '../lib/odooJobs';
import { linkRelatedJobs } from '../lib/odooSales';

type Row = Record<string, unknown>;
type Handler = (model: string, method: string, args: unknown[], kw: Row) => unknown;

function fake(handle: Handler, fields: string[] = ['sale_id', 'date_end', 'stage_id', 'description']) {
  const calls: { model: string; method: string; args: unknown[]; kw: Row }[] = [];
  return {
    calls,
    session: { kind: 'oca' as const, me: 40, fields, closedStage: true, apps: {} } as never,
    async markDone(id: number) {
      calls.push({ model: 'fsm.order', method: 'markDone', args: [id], kw: {} });
    },
    async call(model: string, method: string, args: unknown[], kw: Row = {}) {
      calls.push({ model, method, args, kw });
      return handle(model, method, args, kw);
    },
  };
}

const NEW = Date.parse('2026-12-11T00:00:00Z');
const ref = { model: 'fsm.order' as const, id: 21, name: 'FO015' };
const ticket = (extra: object = {}) => ({ lines: [], order: { id: 15, name: 'S00015' }, estimateAt: 1, ...extra });

describe('jobs and their quotation', () => {
  it('only treats jobs made since the release this way', () => {
    expect(linksOn({ savedAt: NEW })).toBe(true);
    expect(linksOn({ savedAt: 1000 })).toBe(false);
  });

  it('writes the quotation on the job, and says no when this Odoo has no sale link', async () => {
    const c = fake(() => true);
    expect(await linkOrderToJob(c, ref, 15)).toBe(true);
    expect(c.calls[0]).toMatchObject({ model: 'fsm.order', method: 'write', args: [[21], { sale_id: 15 }] });
    expect(await linkOrderToJob(fake(() => true, ['date_end']), ref, 15)).toBe(false);
  });

  it('closes as Quote for a saved estimate nobody invoiced, Completed once it has an invoice', async () => {
    const open = fake(() => [{ id: 15, invoice_ids: [] }]);
    expect(await stageToClose(open, { savedAt: NEW, ticket: ticket() })).toBe('Quote');
    const billed = fake(() => [{ id: 15, invoice_ids: [7] }]);
    expect(await stageToClose(billed, { savedAt: NEW, ticket: ticket() })).toBe('Completed');
    // A picked order (the job that finishes a quote) and a plain ticket close as Completed.
    expect(await stageToClose(open, { savedAt: NEW, ticket: ticket({ linked: true }) })).toBe('Completed');
    expect(await stageToClose(open, { savedAt: NEW, ticket: ticket({ estimateAt: undefined }) })).toBe('Completed');
    expect(await stageToClose(open, { savedAt: 1000, ticket: ticket() })).toBe('Completed');
  });

  it('closes a callback as Warranty unless something was billed', async () => {
    const open = fake(() => [{ id: 15, invoice_ids: [] }]);
    expect(await stageToClose(open, { savedAt: NEW, earlierJob: { id: 14, name: 'FO014' } })).toBe('Warranty');
    const billed = fake(() => [{ id: 15, invoice_ids: [9] }]);
    expect(await stageToClose(billed, { savedAt: NEW, ticket: ticket(), earlierJob: { id: 14, name: 'FO014' } })).toBe('Completed');
  });

  it('moves the job to the named stage, making the stage the first time', async () => {
    const made = fake((m, method) => (m === 'fsm.stage' && method === 'search' ? [] : m === 'fsm.stage' ? 9 : true));
    await closeAsStage(made, ref, 'Warranty', 1000);
    expect(made.calls.find((x) => x.method === 'create')?.args[0]).toMatchObject({ name: 'Warranty', is_closed: true });
    expect(made.calls.find((x) => x.model === 'fsm.order')?.args[1]).toMatchObject({ stage_id: 9 });
    const there = fake((m, method) => (method === 'search' ? [6] : true));
    await closeAsStage(there, ref, 'Quote', 1000);
    expect(there.calls.some((x) => x.method === 'create')).toBe(false);
  });

  it('lists a job on an invoice that already exists, with the right count', async () => {
    const c = fake((m, method) => (method === 'read' ? (m === 'fsm.order' ? [{ invoice_ids: [3, 8] }] : [{ fsm_order_ids: [25] }]) : true));
    expect(await addCallbackToInvoice(c, 30, { id: 14, name: 'FO014' })).toBe(true);
    const w = c.calls.find((x) => x.model === 'account.move' && x.method === 'write')!;
    expect(w.args).toEqual([[8], { fsm_order_ids: [[4, 30]], fsm_order_count: 2 }]);
    expect(await addCallbackToInvoice(fake(() => [{ invoice_ids: [] }]), 30, { id: 14, name: 'FO014' })).toBe(false);
  });

  it("puts the quotation's other jobs and the earlier job on the invoice", async () => {
    const c = fake((m, method) => (method === 'search' ? [21] : method === 'read' ? [{ fsm_order_ids: [25] }] : true));
    await linkRelatedJobs(c, 17, 25, 15, 14);
    const written = c.calls.filter((x) => x.model === 'account.move' && x.method === 'write').map((x) => (x.args[1] as { fsm_order_ids: number[][] }).fsm_order_ids[0][1]);
    expect(written.sort()).toEqual([14, 21]);
  });

  it('sends the link and the callback notes once, then closes in the right stage', async () => {
    const c = fake((m, method) => (m === 'sale.order' ? [{ id: 15, invoice_ids: [] }] : m === 'fsm.stage' && method === 'search' ? [6] : m === 'fsm.order' && method === 'read' ? [{ id: 21, stage_id: [1, 'New'], invoice_ids: [] }] : m === 'fsm.order' && method === 'search' ? [21] : m === 'fsm.order' && method === 'search_read' ? [{ id: 21, stage_id: [1, 'New'] }] : true));
    const job = { id: 'j', savedAt: NEW, notes: '', what: '', status: 'open' as const, odooJob: ref, odooSent: { notes: '', steps: {}, done: false }, ticket: ticket() };
    expect(jobChanged(job)).toBe(true);
    const sent = await pushJobChanges(c, job);
    expect(sent.order).toBe(15);
    expect(c.calls.filter((x) => x.method === 'write' && (x.args[1] as Row).sale_id === 15)).toHaveLength(1);
    expect(jobChanged({ ...job, odooSent: sent })).toBe(false);
    const closed = await pushJobChanges(c, { ...job, status: 'done', odooSent: sent });
    expect(closed.done).toBe(true);
    expect(c.calls.some((x) => x.method === 'markDone')).toBe(false);
    expect(c.calls.some((x) => x.model === 'fsm.order' && x.method === 'write' && (x.args[1] as Row).stage_id === 6)).toBe(true);
  });

  it('leaves older jobs alone', () => {
    const job = { id: 'j', savedAt: 1000, notes: '', status: 'open' as const, odooJob: ref, odooSent: { notes: '', steps: {}, done: false }, ticket: ticket() };
    expect(jobChanged(job)).toBe(false);
  });

  it('lists closed jobs at the customer\'s houses', async () => {
    const c = fake(() => [{ id: 21, name: 'FO015', stage_id: [2, 'Completed'], date_end: false, write_date: '2026-12-10 22:00:00' }]);
    const r = await fetchEarlierJobs(c, 5);
    expect(r[0]).toMatchObject({ id: 21, name: 'FO015', stage: 'Completed' });
  });
});

describe('warranty cover at booking', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  it('says what is covered, or that cover ended', () => {
    expect(coverText({ laborUntil: now + 86_400_000 * 30 }, now)).toMatchObject({ expired: false });
    expect(coverText({ laborUntil: now - 86_400_000 }, now)).toMatchObject({ expired: true });
    expect(coverText(undefined, now)).toBeUndefined();
  });
});
