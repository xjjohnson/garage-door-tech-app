import { closeRefusal, closeRules, isCloseRefusal, missingOnOrder } from '../lib/odooCloseRules';
import { applyState, pushJobChanges, readJobStates } from '../lib/odooJobs';
import { finishRepeat, planProduct, repeatOfOrder, saleRecurringOn } from '../lib/odooPlanSales';
import { moved, resequence } from '../lib/odooRoutes';
import { setUpPlan } from '../lib/planSetup';
import { blankPlan } from '../lib/maintenancePlans';
import { toTicketPlan } from '../components/PlanRow';
import { Appointment, inDayOrder } from '../lib/schedule';
import { runSetupCheck } from '../lib/setupCheck';

type Row = Record<string, unknown>;
type Handler = (model: string, method: string, args: unknown[], kw: Row) => unknown;

/** A pretend Odoo client: `handle` answers; every call is recorded. */
function fake(handle: Handler, fields: string[] = ['sequence', 'dayroute_id', 'scheduled_date_start', 'stage_id', 'date_end']) {
  const calls: { model: string; method: string; args: unknown[]; kw: Row }[] = [];
  return {
    calls,
    session: { kind: 'oca' as const, me: 40, fields, closedStage: true, apps: {} } as never,
    async call(model: string, method: string, args: unknown[], kw: Row = {}) {
      calls.push({ model, method, args, kw });
      const r = handle(model, method, args, kw);
      if (r instanceof Error) throw r;
      return r;
    },
  };
}

const visit = (id: string, hour: number, seq?: number): Appointment => ({ id, start: Date.UTC(2026, 11, 7, hour), minutes: 60, name: id, address: '', phone: '', what: '', status: 'booked', createdAt: 1, updatedAt: 1, ...(seq !== undefined ? { odooSeq: seq } : {}) });

describe('routes: the order of a day', () => {
  it('stays in time order while every job has Odoo\'s default sequence or none', () => {
    const list = [visit('b', 11, 10), visit('a', 9, 10), visit('c', 13)];
    expect(inDayOrder(list).map((v) => v.id)).toEqual(['a', 'b', 'c']);
  });

  it('follows the sequence once the office put the day in order, time breaking ties', () => {
    const list = [visit('a', 9, 30), visit('b', 11, 10), visit('c', 13, 20), visit('d', 8, 20)];
    expect(inDayOrder(list).map((v) => v.id)).toEqual(['b', 'd', 'c', 'a']);
  });

  it('moves a stop and only writes the sequences that change', () => {
    expect(moved([1, 2, 3], 2, -1)).toEqual([2, 1, 3]);
    expect(moved([1, 2, 3], 1, -1)).toBeNull();
    const seqs = resequence([2, 1, 3], new Map([[1, 10], [2, 10], [3, 10]]));
    expect([...seqs]).toEqual([[1, 20], [3, 30]]);
  });

  it('takes the sequence and route name from Odoo into the visit, and drops a route that was taken off', () => {
    const v = visit('odoo-5', 9);
    const next = applyState(v, { id: 5, personId: 40, done: false, seq: 20, route: 'North' }, 40, 99);
    expect(next?.keep).toMatchObject({ odooSeq: 20, routeName: 'North' });
    const off = applyState(next!.keep!, { id: 5, personId: 40, done: false, seq: 20 }, 40, 100);
    expect(off?.keep?.routeName).toBeUndefined();
    expect(applyState(next!.keep!, { id: 5, personId: 40, done: false, seq: 20, route: 'North' }, 40, 101)).toBeNull();
  });

  it('reads sequence and route name when Odoo has day routes, and nothing extra when it does not', async () => {
    const withRoutes = fake((model, method) => {
      if (method === 'fields_get') return {};
      if (model === 'fsm.order' && method === 'search') return [5];
      if (model === 'fsm.order' && method === 'read') return [{ id: 5, person_id: [40, 'Me'], sequence: 20, dayroute_id: [9, 'DR1'], stage_id: [1, 'New'] }];
      if (model === 'fsm.route.dayroute') return [{ id: 9, route_id: [3, 'North'] }];
      if (model === 'fsm.stage') return [];
      return [];
    });
    const [s] = await readJobStates(withRoutes, 'fsm.order', [5]);
    expect(s).toMatchObject({ seq: 20, route: 'North' });
    const plain = fake((model, method) => (model === 'fsm.order' && method === 'search' ? [5] : model === 'fsm.order' && method === 'read' ? [{ id: 5, person_id: [40, 'Me'], stage_id: [1, 'New'] }] : []), ['scheduled_date_start', 'stage_id']);
    const [p] = await readJobStates(plain, 'fsm.order', [5]);
    expect(p.seq).toBeUndefined();
    expect(plain.calls.some((x) => x.model === 'fsm.route.dayroute')).toBe(false);
  });
});

describe('stage validation: what Odoo needs to close a job', () => {
  const odoo = (required: Row[]) =>
    fake((model, method, _a, kw) => {
      if (model === 'fsm.stage' && method === 'fields_get') return { validate_field_ids: {} };
      if (model === 'fsm.stage' && method === 'search_read') return [{ id: 4, name: 'Completed', validate_field_ids: required.map((r) => r.id) }];
      if (model === 'ir.model.fields') return required;
      if (model === 'fsm.order' && method === 'search') return [5];
      if (model === 'fsm.order' && method === 'read') return [{ id: 5, person_id: [40, 'Me'], date_end: false, location_id: [1, 'House'] }];
      void kw;
      return [];
    });

  it('lists the required fields by label, and which are still empty on the order', async () => {
    const c = odoo([{ id: 1, name: 'date_end', field_description: 'Actual End' }, { id: 2, name: 'location_id', field_description: 'Location' }]);
    const rules = await closeRules(c);
    expect(rules).toEqual({ stage: 'Completed', fields: [{ name: 'date_end', label: 'Actual End' }, { name: 'location_id', label: 'Location' }] });
    expect((await missingOnOrder(c, 5, rules!)).map((f) => f.label)).toEqual(['Actual End']);
  });

  it('is null (and does nothing) when Odoo has no such app', async () => {
    const c = fake((_m, method) => (method === 'fields_get' ? { name: {} } : []));
    expect(await closeRules(c)).toBeNull();
  });

  it("puts Odoo's refusal in plain words", () => {
    const msg = 'Cannot move to stage Completed until the date_end field is set.';
    expect(isCloseRefusal(msg)).toBe(true);
    expect(closeRefusal(msg, { date_end: 'Actual End' })).toBe('Odoo needs Actual End before it can close this job.');
    expect(closeRefusal('Something else broke')).toBe('Something else broke');
  });

  it('keeps what already went to Odoo when the close is refused, and records why', async () => {
    const c = Object.assign(
      odoo([{ id: 1, name: 'date_end', field_description: 'Actual End' }]),
      { markDone: async () => { throw new Error('Cannot move to stage Completed until the date_end field is set.'); } },
    );
    const saved: unknown[] = [];
    const job = {
      id: 'j1',
      notes: '',
      what: '',
      status: 'done' as const,
      steps: { arrivedAt: 1000 },
      odooJob: { model: 'fsm.order' as const, id: 5, name: 'FO5' },
      odooSent: { notes: '', steps: {}, done: false },
    };
    await expect(pushJobChanges(c, job, (s) => saved.push(s))).rejects.toThrow(/Cannot move/);
    // The Arrived note was saved as sent before the close failed, so a retry doesn't post it again.
    expect(saved.some((s) => (s as { steps: { arrivedAt?: number } }).steps.arrivedAt === 1000)).toBe(true);
    expect((saved[saved.length - 1] as { closeNeeds?: string }).closeNeeds).toBe('Odoo needs Actual End before it can close this job.');
  });
});

describe('sale recurring: a plan sold as an Odoo product', () => {
  const SELECTION = [['no', 'x'], ['recurring', 'Create a recurring order']];
  const supported = (extra: Handler = () => undefined) =>
    fake((model, method, args, kw) => {
      if (method === 'fields_get') {
        if (model === 'product.template') return { field_service_tracking: { selection: SELECTION }, fsm_recurring_template_id: {} };
        if (model === 'sale.order.line') return { fsm_recurring_id: {} };
        if (model === 'fsm.recurring') return { sale_line_id: {}, end_date: {}, fsm_order_template_id: {}, location_id: {}, agreement_id: {} };
        if (model === 'sale.order') return { fsm_location_id: {} };
        if (model === 'fsm.frequency.set') return { fsm_frequency_ids: {}, buffer_early: {} };
        if (model === 'fsm.frequency') return { interval_type: {}, interval: {} };
        if (model === 'agreement') return { name: {}, partner_id: {}, code: {}, start_date: {}, end_date: {}, description: {} };
        return {};
      }
      const r = extra(model, method, args, kw);
      if (r !== undefined) return r;
      if (model === 'fsm.frequency.set') return method === 'create' ? 40 : [];
      if (model === 'fsm.recurring' && method === 'create') return 50;
      if (model === 'agreement' && method === 'create') return 60;
      if (model === 'ir.sequence') return 'AGR9';
      if (model === 'fsm.location' || model === 'res.partner') return [{ id: 8 }];
      return true;
    });
  const plan = toTicketPlan({ ...blankPlan(), id: 3, name: 'Yearly tune-up', everyMonths: 12, visitsPerYear: 1, daysAhead: 30, termMonths: 12, priceCents: 15000 });
  const NOW = Date.UTC(2026, 10, 17);

  it('is detected only when every piece is there', async () => {
    expect(await saleRecurringOn(supported())).toBe(true);
    expect(await saleRecurringOn(fake(() => ({})))).toBe(false);
  });

  it('finds the product made for a plan by its template name', async () => {
    const c = supported((model, method) => (model === 'product.product' && method === 'search_read' ? [{ id: 77 }] : undefined));
    expect(await planProduct(c, 'Yearly tune-up')).toBe(77);
    expect(c.calls.find((x) => x.model === 'product.product')!.args[0]).toContainEqual(['product_tmpl_id.fsm_recurring_template_id.name', '=', 'Yearly tune-up']);
  });

  it('waits for the confirmation, and makes no repeat of its own, while the quotation is a draft', async () => {
    const c = supported((model, method) => {
      if (model === 'sale.order.line' && method === 'search_read') return [{ fsm_recurring_id: false }];
      if (model === 'sale.order' && method === 'read') return [{ state: 'draft' }];
      return undefined;
    });
    const r = await setUpPlan(c, 7, { customer: 'Sam', address: '1 Oak St' }, plan, NOW, { orderId: 12 });
    expect(r).toEqual({ waiting: true });
    expect(c.calls.some((x) => x.model === 'fsm.recurring' && x.method === 'create')).toBe(false);
    expect(c.calls.some((x) => x.model === 'agreement' && x.method === 'create')).toBe(false);
  });

  it("finishes the repeat Odoo made instead of making a second one, and still makes the agreement", async () => {
    const c = supported((model, method) => (model === 'sale.order.line' && method === 'search_read' ? [{ fsm_recurring_id: [81, 'REC'] }] : undefined));
    const r = await setUpPlan(c, 7, { customer: 'Sam', address: '1 Oak St' }, plan, NOW, { orderId: 12 });
    expect(r).toEqual({ repeatId: 81, agreementId: 60 });
    expect(c.calls.some((x) => x.model === 'fsm.recurring' && x.method === 'create')).toBe(false);
    const w = c.calls.find((x) => x.model === 'fsm.recurring' && x.method === 'write')!;
    expect(w.args).toEqual([[81], { start_date: '2027-11-17 00:00:00', end_date: '2027-11-18 00:00:00' }]);
  });

  it('falls back to the phone making the repeat when the invoice is made and Odoo never confirmed the quotation', async () => {
    const c = supported((model, method) => {
      if (model === 'sale.order.line' && method === 'search_read') return [{ fsm_recurring_id: false }];
      if (model === 'sale.order' && method === 'read') return [{ state: 'draft' }];
      return undefined;
    });
    const r = await setUpPlan(c, 7, { customer: 'Sam', address: '1 Oak St' }, plan, NOW, { orderId: 12, invoiced: true });
    expect(r.repeatId).toBe(50);
  });

  it('works as before when the quotation has no plan product', async () => {
    const c = supported((model, method) => (model === 'sale.order.line' && method === 'search_read' ? [] : undefined));
    expect(await repeatOfOrder(c, 12, 'Yearly tune-up')).toEqual({ kind: 'none' });
    const r = await setUpPlan(c, 7, { customer: 'Sam', address: '1 Oak St' }, plan, NOW, { orderId: 12 });
    expect(r).toEqual({ repeatId: 50, agreementId: 60 });
  });

  it('starts the repeat it finishes', async () => {
    const c = supported();
    await finishRepeat(c, 81, { now: NOW, everyMonths: 6 });
    expect(c.calls.some((x) => x.model === 'fsm.recurring' && x.method === 'action_start')).toBe(true);
  });
});

describe('setup check rows for the three apps', () => {
  it('show as info (not a problem) when the apps are missing', async () => {
    const c = {
      session: { kind: 'oca' as const, me: 1, apps: { sales: true, invoicing: true, products: true }, name: 'x', uid: 2 },
      async call(_m: string, method: string) {
        if (method === 'fields_get') throw new Error('nope');
        if (method === 'search_count') return 0;
        return [];
      },
    };
    const rows = await runSetupCheck(c as never);
    for (const id of ['closerules', 'planproducts', 'routes']) expect(rows.find((r) => r.id === id)?.state).toBe('info');
  });
});
