import { useLocalSearchParams } from 'expo-router';
import { Text } from '../../components/AppText';
import { Page } from '../../components/Page';
import { useJobs } from '../../lib/useJobs';
import { CustomerViewScreen } from '../../screens/CustomerViewScreen';
import { colors, type } from '../../theme';

/** /ticket-show/<job id>: the job's estimates as the customer sees them, to choose and sign. */
export default function TicketShowRoute() {
  const { id, sign } = useLocalSearchParams<{ id: string; sign?: string }>();
  const { jobs, loaded } = useJobs();
  const job = jobs.find((j) => j.id === id);
  return (
    <Page title={job?.estimates?.some((e) => !e.declinedAt) ? 'Your options' : 'Your estimate'} testID="customer-page">
      {job ? <CustomerViewScreen job={job} sign={sign === '1'} /> : loaded ? <Text style={{ fontSize: type.body, color: colors.text }}>That job isn't saved on this phone any more.</Text> : null}
    </Page>
  );
}
