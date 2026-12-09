import { useLocalSearchParams } from 'expo-router';
import { Page } from '../../components/Page';
import { ProductEditScreen } from '../../screens/ProductEditScreen';

/** /product/<Odoo product id>: one part, edited on one page. */
export default function ProductRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Page title="Part" testID="product-page">
      <ProductEditScreen productId={Number(id)} />
    </Page>
  );
}
