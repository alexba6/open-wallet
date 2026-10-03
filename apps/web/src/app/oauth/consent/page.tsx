import type { Metadata } from 'next';
import { ConsentScreen } from '@/features/oauth/consent-screen';
import { requireSession } from '@/lib/server-session';

export const metadata: Metadata = { title: 'Authorize an application — open-wallet' };

/**
 * OAuth consent screen, outside the `(app)` group: no sidebar or navigation, nothing to
 * distract from the decision to make.
 *
 * The session is required here, on the server side: without it, the user goes off to
 * sign in (password or SSO) and comes back to this very URL, request included, thanks
 * to the path passed on by the proxy.
 */
export default async function ConsentPage({ searchParams }: PageProps<'/oauth/consent'>) {
  await requireSession();
  const { request } = await searchParams;

  return <ConsentScreen requestId={typeof request === 'string' ? request : ''} />;
}
