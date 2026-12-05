import { setAddonForTests } from '../lib/addonStatus';
import { EMPTY_BUSINESS } from '../lib/invoices';
import { plansProblem } from '../lib/maintenancePlans';
import { clearPending, pendingBusiness, queueBusiness, saveStatus, setSaveStatus } from '../lib/settingsSync';
import { sameBusiness } from '../lib/odooSettings';
import { planOf } from '../lib/planRecords';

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
