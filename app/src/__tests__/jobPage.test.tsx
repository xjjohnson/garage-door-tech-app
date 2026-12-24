import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { DEFAULT_MATCH_FORM } from '../lib/forms';
import { ATTACHMENTS_STORAGE_KEY } from '../lib/attachments';
import { DeviceMedia } from '../lib/deviceMedia';
import { createJob, JOBS_STORAGE_KEY, parseJobs } from '../lib/jobs';
import { addDays, parseSchedule, SCHEDULE_STORAGE_KEY, startOfDay } from '../lib/schedule';
import { addTyped, EMPTY_TICKET } from '../lib/ticket';
import { renderApp } from '../testing/renderApp';

const mockMedia = { takePhoto: jest.fn(async () => 'file:///photos/p1.jpg') } as unknown as DeviceMedia;
jest.mock('../lib/deviceMedia', () => ({ deviceMedia: () => mockMedia }));

const settle = async () => {
  for (let i = 0; i < 15; i++) await act(async () => undefined);
};
const tap = async (id: string) => { await fireEvent.press(screen.getByTestId(id)); await settle(); };
const saved = async () => parseJobs((await AsyncStorage.getItem(JOBS_STORAGE_KEY))!)[0]!;

const start = async (withTicket: boolean) => {
  await AsyncStorage.clear();
  const job = createJob({ mode: 'match', form: DEFAULT_MATCH_FORM }, { customer: 'Josh', address: '12 Oak St', phone: '555-0100', notes: '' }, { title: '' }, 1000, 'j1');
  if (withTicket) {
    job.ticket = { ...addTyped(addTyped(EMPTY_TICKET, { name: 'Spring labor', unitCents: 15000, kind: 'service' }, 'a'), { name: 'Spring', unitCents: 4500, kind: 'material' }, 'b'), id: 'e1', title: 'Estimate 1' };
    job.estimates = [{ ...addTyped(EMPTY_TICKET, { name: 'New door', unitCents: 90000, kind: 'material' }, 'c'), id: 'e2', title: 'Estimate 2' }];
  }
  await AsyncStorage.setItem(JOBS_STORAGE_KEY, JSON.stringify([job]));
  await renderApp('/job/j1');
  await settle();
};

it('offers to start the ticket until there is something to show the customer', async () => {
  await start(false);
  expect(screen.getByTestId('job-start-ticket')).toBeTruthy();
  expect(screen.queryByTestId('job-present')).toBeNull();
  expect(screen.getByTestId('job-customer')).toHaveTextContent(/Josh.*Call.*Text.*12 Oak St/);
});

it('shows each option as a card, and tapping the other one opens it as the ticket', async () => {
  await start(true);
  expect(screen.getByTestId('job-present')).toBeTruthy();
  await tap('job-tab-work');
  expect(screen.getByTestId('job-option-e1')).toHaveTextContent(/Option 1.*Labor.*Spring labor.*Parts.*Spring/);
  expect(screen.getByTestId('job-option-e2')).toHaveTextContent(/Option 2.*New door/);
  await tap('job-option-open-e2');
  expect((await saved()).ticket).toMatchObject({ id: 'e2' });
  expect(screen.getByTestId('ticket')).toBeTruthy();
});

it('removes an option from its menu', async () => {
  await start(true);
  await tap('job-tab-work');
  await tap('job-option-menu-e2');
  await tap('job-option-remove-e2');
  expect(screen.queryByTestId('job-option-e2')).toBeNull();
  expect((await saved()).ticket).toMatchObject({ id: 'e1' });
});

it('takes a photo from the ticket and keeps it on the job', async () => {
  await start(true);
  await tap('job-tab-work');
  await tap('job-open-ticket');
  await tap('ticket-camera');
  expect(screen.getByTestId('ticket-photo-note')).toHaveTextContent(/saved on the job under Before/);
  expect(JSON.parse((await AsyncStorage.getItem(ATTACHMENTS_STORAGE_KEY))!).photos).toMatchObject([{ jobId: 'j1', uri: 'file:///photos/p1.jpg', kind: 'before' }]);
});

it("changes the job's appointment and comes back to the job, keeping its arrival window", async () => {
  const day = addDays(startOfDay(Date.now()), 1);
  await start(false);
  await AsyncStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify([{ id: 'v1', jobId: 'j1', start: day + 9 * 3_600_000, minutes: 60, windowMinutes: 60, name: 'Josh', address: '12 Oak St', phone: '', what: '', status: 'booked', createdAt: 1, updatedAt: 1 }]));
  await renderApp('/job/j1');
  await settle();
  expect(screen.getByTestId('job-visit')).toHaveTextContent(/Arrive 9:00.*Tomorrow.*Change/);
  await tap('job-visit');
  await fireEvent.press(within(screen.getByTestId('book-time')).getByText('2:00 pm'));
  await tap('book-save');
  expect(screen.queryByTestId('book-sheet')).toBeNull();
  expect(screen.getByTestId('job-visit')).toHaveTextContent(/Arrive 2:00/);
  expect(parseSchedule(await AsyncStorage.getItem(SCHEDULE_STORAGE_KEY))).toMatchObject([{ id: 'v1', windowMinutes: 60 }]);
});
