import { useLocalSearchParams } from 'expo-router';
import { Page } from '../components/Page';
import { ScheduleScreen } from '../screens/ScheduleScreen';

/**
 * /schedule: booked visits by day. /schedule?book=<customer id> opens booking
 * for that customer (book=new opens it for anyone); /schedule?job=<job id> books (or moves) that job's visit,
 * and with back=1 returns to the job afterwards.
 */
export default function ScheduleRoute() {
  const { book, job, back } = useLocalSearchParams<{ book?: string; job?: string; back?: string }>();
  return (
    <Page title="Schedule" testID="schedule-page">
      <ScheduleScreen bookFor={book} forJob={job} goBack={!!back} />
    </Page>
  );
}
