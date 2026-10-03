import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { LoginScreen } from '@/features/auth/login-screen';
import { safeNext } from '@/lib/safe-next';
import { getAuthProviders, getSession } from '@/lib/server-session';

export const metadata: Metadata = { title: 'Sign in — open-wallet' };

/**
 * Sign-in screen, outside the `(app)` group: it is the only page reachable without a
 * session, and therefore the only one the application layout — which requires a session
 * — must not wrap.
 */
export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const { next } = await searchParams;
  const destination = safeNext(next);

  // An already signed-in user coming back here ("back" button, bookmarked link) has
  // nothing to do here.
  if (await getSession()) {
    redirect(destination);
  }

  return <LoginScreen next={destination} providers={await getAuthProviders()} />;
}
