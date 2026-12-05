import { setAddonForTests } from '../lib/addonStatus';
import { EMPTY_BUSINESS } from '../lib/invoices';
import { plansProblem } from '../lib/maintenancePlans';
import { clearPending, pendingBusiness, queueBusiness, saveStatus, setSaveStatus } from '../lib/settingsSync';
import { sameBusiness } from '../lib/odooSettings';
import { planOf, planRecords } from '../lib/planRecords';
import { planTemplate } from '../lib/odooRecurring';

type Call = [string, string, unknown[], Record<string, unknown>?];
const REAL = { name: 'Johnsons Co', phone: '555', cashtag: '$real', venmo: '', zelle: '', reviewUrl: '', textOnMyWay: '', textEta: '', textConfirm: '', textReview: '', planHeading: '', paymentsHeading: '', customerTypes: [], useOdooLogo: false, industry: 'garage_doors', discountPresets: [10], remindersOn: true, followUpMonths: 6, warrantyNoticeDays: 30 };

beforeEach(() => setAddonForTests(null));

describe('maintenance plans', () => {
  it('say the Agreement app is needed when Odoo lacks it, even with the add-on present', async () => {
    setAddonForTests({ features: ['status'] });
    expect(await plansProblem({ call: async () => { throw new Error('no'); } } as never)).toMatch(/Agreement/);
  });

  it('finds the plan an old agreement was made from by name when ids come from two places', () => {
    const plans = [{ id: 3, name: 'Yearly tune-up' }, { id: 7, name: 'Other' }];
    expect(planOf({ name: 'Yearly tune-up', notes: 'Plan #7.' }, plans)).toBe(3);
    expect(planOf({ name: 'Renamed', notes: 'Plan #7.' }, plans)).toBe(7);
  });
});

describe('saving business details', () => {
  it('notices a changed appointment confirmation text', () => {
    expect(sameBusiness({ ...EMPTY_BUSINESS, textConfirm: 'a' }, { ...EMPTY_BUSINESS, textConfirm: 'b' })).toBe(false);
  });

  it('reports saving, and the reason for a refusal', () => {
    queueBusiness(EMPTY_BUSINESS);
    expect(saveStatus().state).toBe('saving');
    setSaveStatus({ state: 'error', message: 'The review link must start with http://' });
    expect(saveStatus()).toMatchObject({ state: 'error' });
    clearPending(pendingBusiness()!);
  });
});

describe('plans named by the recurring template', () => {
  it('finds the plan from the visit even when the agreement was renamed', () => {
    const plans = [{ id: 3, name: 'Yearly tune-up', noticeDays: 30 }, { id: 7, name: 'Other', noticeDays: 30 }] as never[];
    const agreements = [{ id: 1, name: 'Old name', notes: '', active: true }];
    const repeats = [{ id: 9, name: 'r', status: 'Active', active: true, agreementId: 1, templateName: 'Other' }];
    expect(planRecords(agreements as never, repeats as never, plans, '2026-12-05')[0]?.planId).toBe(7);
  });

  it('makes the template once for a plan, and skips quietly without the app', async () => {
    const made: unknown[] = [];
    const c = {
      call: async (model: string, method: string, args: unknown[]) => {
        if (method === 'fields_get') {
          if (model !== 'fsm.recurring.template') throw new Error('no model');
          return { name: {}, description: {}, fsm_frequency_set_id: {}, max_orders: {} };
        }
        if (method === 'search') return [];
        if (method === 'create') {
          made.push(args[0]);
          return 55;
        }
        return [];
      },
    };
    const plan = { name: 'Twice-a-year service', description: 'Tune-up', everyMonths: 6, termMonths: 12 };
    expect(await planTemplate(c as never, plan, 4)).toBe(55);
    expect(made).toEqual([{ name: 'Twice-a-year service', description: 'Tune-up', fsm_frequency_set_id: 4, max_orders: 2 }]);
    expect(await planTemplate({ call: async () => { throw new Error('no'); } } as never, plan, 4)).toBeUndefined();
  });
});
