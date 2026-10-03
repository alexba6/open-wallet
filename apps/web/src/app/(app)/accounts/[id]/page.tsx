import { AccountDetailScreen } from '@/features/accounts/account-detail-screen';

export default async function AccountDetailPage({ params }: PageProps<'/accounts/[id]'>) {
  const { id } = await params;
  return <AccountDetailScreen accountId={id} />;
}
