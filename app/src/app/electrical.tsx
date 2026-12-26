import { Page } from '../components/Page';
import { ElectricalCalcScreen } from '../screens/ElectricalCalcScreen';

export default function ElectricalRoute() {
  return (
    <Page title="Electrical calculators" testID="electrical-page">
      <ElectricalCalcScreen />
    </Page>
  );
}
