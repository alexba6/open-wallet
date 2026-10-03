import { ProductDetailScreen } from '@/features/products/product-detail-screen';

export default async function ProductDetailPage({ params }: PageProps<'/products/[id]'>) {
  const { id } = await params;
  return <ProductDetailScreen productId={id} />;
}
