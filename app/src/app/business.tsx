import { OwnerOnly } from '../components/OwnerOnly';
import { Page } from '../components/Page';
import { BusinessScreen } from '../screens/BusinessScreen';

export default function PageRoute() {
  return (
    <Page title="Your business" testID="business-page">
      <OwnerOnly what="Your business">
        <BusinessScreen />
      </OwnerOnly>
    </Page>
  );
}
