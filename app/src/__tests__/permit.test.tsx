import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { DEFAULT_MATCH_FORM } from '../lib/forms';
import { resetIndustryForTests } from '../lib/industry';
import { createJob, JOBS_STORAGE_KEY, parseJobs } from '../lib/jobs';
import { jobChanged, sentAtCreate } from '../lib/odooJobs';
import { EMPTY_PERMIT, parsePermit, permitKey, permitNote, pushPermit, usuallyNeedsPermit } from '../lib/permit';
import { renderApp } from '../testing/renderApp';

function fakeOdoo(existing: number[] = []) {
  const calls: { model: string; method: string; args: unknown[]; kw: Record<string, unknown> }[] = [];
  const client = {
    session: { uid: 7 },
    call: async (model: string, method: string, args: unknown[], kw: Record<string, unknown> = {}) => {
      calls.push({ model, method, args, kw });
      if (method === 'search' && model === 'mail.activity') return existing;
      if (method === 'search' && model === 'ir.model') return [55];
      if (method === 'search_read') return [{ res_id: 3 }];
      return true;
    },
  };
  return { client: client as never as Parameters<typeof pushPermit>[0], calls };
}
const ref = { model: 'fsm.order', id: 500 };

describe('permit', () => {
  it('reads what was saved and drops the rest', () => {
    expect(parsePermit(undefined)).toBeUndefined();
    expect(parsePermit({ who: 'bogus', result: 'x', number: 4 })).toEqual({ ...EMPTY_PERMIT });
    expect(parsePermit({ who: 'other', number: '99', filed: '2026-12-01', inspect: '2026-12-09', result: 'passed', notes: 'n' })).toMatchObject({ who: 'other', number: '99', result: 'passed' });
  });

  it('hints for the kinds of job that usually need a permit', () => {
    for (const w of ['Panel upgrade', 'EV charger install', 'Generator or transfer switch']) expect(usuallyNeedsPermit(w)).toBe(true);
    for (const w of ['Ceiling fan', 'Troubleshoot', undefined]) expect(usuallyNeedsPermit(w)).toBe(false);
  });

  it('the note says who pulls it and only what applies', () => {
    expect(permitNote({ ...EMPTY_PERMIT, number: 'BP-12', inspect: '2027-01-05' })).toBe('Permit: We pull it, permit BP-12, inspection 2027-01-05 (from the app)');
    expect(permitNote({ ...EMPTY_PERMIT, who: 'none', number: 'ignored' })).toBe('Permit: No permit needed (from the app)');
    expect(permitNote({ ...EMPTY_PERMIT, number: '<b>' })).toContain('&lt;b&gt;');
  });

  it('writes a note and a City inspection to-do; moves it when the date changes; completes it when passed', async () => {
    const a = fakeOdoo();
    await pushPermit(a.client, ref, 'j1', { ...EMPTY_PERMIT, inspect: '2027-01-05' });
    expect(a.calls.find((c) => c.method === 'message_post')?.kw.body).toMatch(/^Permit: We pull it/);
    const made = a.calls.find((c) => c.model === 'mail.activity' && c.method === 'create')!;
    expect(made.args[0]).toMatchObject({ res_model_id: 55, res_id: 500, summary: 'City inspection', date_deadline: '2027-01-05' });

    const b = fakeOdoo([81]);
    await pushPermit(b.client, ref, 'j1', { ...EMPTY_PERMIT, inspect: '2027-01-12' });
    expect(b.calls.some((c) => c.method === 'create')).toBe(false);
    expect(b.calls.find((c) => c.method === 'write')?.args).toEqual([[81], { date_deadline: '2027-01-12' }]);

    const d = fakeOdoo([81]);
    await pushPermit(d.client, ref, 'j1', { ...EMPTY_PERMIT, inspect: '2027-01-12', result: 'passed' });
    expect(d.calls.some((c) => c.method === 'action_done')).toBe(true);
  });

  it('makes no to-do when nobody is pulling a permit or there is no date', async () => {
    const a = fakeOdoo();
    await pushPermit(a.client, ref, 'j1', { ...EMPTY_PERMIT, who: 'none' });
    await pushPermit(a.client, ref, 'j1', { ...EMPTY_PERMIT, inspect: 'soon' });
    expect(a.calls.some((c) => c.model === 'mail.activity' && c.method === 'create')).toBe(false);
  });

  it('a new or changed permit counts as a change to send to Odoo, once', () => {
    const job = { id: 'j1', what: 'Panel upgrade', notes: '', status: 'open' as const, odooJob: { model: 'fsm.order' as const, id: 500, name: 'FSO500' }, odooSent: sentAtCreate('') };
    expect(jobChanged(job)).toBe(false);
    const p = { ...EMPTY_PERMIT, number: 'BP-1' };
    expect(jobChanged({ ...job, permit: p })).toBe(true);
    expect(jobChanged({ ...job, permit: p, odooSent: { ...job.odooSent, permit: permitKey(p) } })).toBe(false);
    expect(jobChanged({ ...job, permit: { ...p, number: 'BP-2' }, odooSent: { ...job.odooSent, permit: permitKey(p) } })).toBe(true);
  });
});

const job = { ...createJob({ mode: 'match', form: { ...DEFAULT_MATCH_FORM } }, { customer: 'Pat Smith', address: '12 Oak St', phone: '', notes: '' }, { title: '' }, 1000, 'j1'), what: 'Panel upgrade' };
const settle = async () => {
  for (let k = 0; k < 5; k++) await act(async () => undefined);
};

describe('permit card on the job', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    await AsyncStorage.setItem(JOBS_STORAGE_KEY, JSON.stringify([job]));
  });
  afterEach(() => resetIndustryForTests(null));

  it('an electrical business gets the card with a hint, and saves what the tech types', async () => {
    resetIndustryForTests('electrical');
    await renderApp('/job/j1');
    await settle();
    await fireEvent.press(screen.getByTestId('job-tab-work'));
    expect(screen.getByTestId('permit-hint')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('permit-start'));
    await fireEvent.changeText(screen.getByTestId('permit-number'), 'BP-77');
    await fireEvent.changeText(screen.getByTestId('permit-inspect'), '2027-01-05');
    await settle();
    let saved = parseJobs(await AsyncStorage.getItem(JOBS_STORAGE_KEY))[0].permit!;
    expect(saved).toMatchObject({ who: 'us', number: 'BP-77', inspect: '2027-01-05' });
    // When the customer or GC pulls it, the number and filed date are not asked for.
    await fireEvent.press(screen.getByText('Customer or GC pulls it'));
    expect(screen.queryByTestId('permit-number')).toBeNull();
    expect(screen.getByTestId('permit-inspect')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('permit-inspect'), 'soon');
    expect(screen.getByTestId('permit-date-warn')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('permit-remove'));
    await settle();
    saved = parseJobs(await AsyncStorage.getItem(JOBS_STORAGE_KEY))[0].permit!;
    expect(saved).toBeUndefined();
  });

  it('a garage door business does not see it', async () => {
    resetIndustryForTests('garage-doors');
    await renderApp('/job/j1');
    await settle();
    await fireEvent.press(screen.getByTestId('job-tab-work'));
    expect(screen.queryByTestId('permit-card')).toBeNull();
  });
});
