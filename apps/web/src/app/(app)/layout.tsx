import { AppShell } from '@/features/layout/app-shell';
import { requireSession } from '@/lib/server-session';

export default async function AppLayout({ children }: LayoutProps<'/'>) {
  const user = await requireSession();

  return <AppShell user={user}>{children}</AppShell>;
}
