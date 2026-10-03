import type { AuthProviders, SessionUser } from '@open-wallet/contracts';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { PATHNAME_HEADER } from '@/proxy';

const API_ORIGIN = process.env.API_ORIGIN ?? 'http://localhost:3001';

/**
 * Session resolved on the server side, before the first render.
 *
 * Checking from the client would cause a flicker: the page would show for a fraction of
 * a second before redirecting to the sign-in screen.
 *
 * An unreachable API returns `null`, not an exception. Letting the error bubble up
 * would make `/login` answer 500 — the very screen people are sent to when something
 * goes wrong, and the only one that should stay standing during an outage. The fallback
 * is safe: "no session" closes the door, it does not open it.
 */
export async function getSession(): Promise<SessionUser | null> {
  const jar = await cookies();
  const header = jar
    .getAll()
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join('; ');

  try {
    const response = await fetch(`${API_ORIGIN}/api/auth/me`, {
      headers: { cookie: header },
      cache: 'no-store',
    });

    return response.ok ? ((await response.json()) as SessionUser) : null;
  } catch {
    // The exact cause is better read in /api/health than in a render trace.
    return null;
  }
}

/**
 * Available sign-in methods, resolved before rendering.
 *
 * Asking for them from the client would make the sign-in screen flicker: the form would
 * only appear after a round trip, on the very page where the user is most in a hurry.
 *
 * An unreachable API must not give a blank page: it falls back to "password only", the
 * default configuration, and the form itself will say that signing in failed.
 */
export async function getAuthProviders(): Promise<AuthProviders> {
  try {
    const response = await fetch(`${API_ORIGIN}/api/auth/providers`, { cache: 'no-store' });

    if (response.ok) {
      return (await response.json()) as AuthProviders;
    }
  } catch {
    // Nothing useful to log here: the /api/health probe will tell it better.
  }

  return { password: true, oidc: false, oidcLabel: 'SSO' };
}

/**
 * Requires a session, or sends the user to authenticate and come back here.
 *
 * The redirect targets `/login`, our screen, and no longer the OIDC provider directly:
 * that is where the sign-in method is chosen, and nothing says a given deployment has
 * an SSO to offer.
 *
 * The return path comes from the header set by the proxy: a layout does not know the
 * requested URL, and without it the user would always come back to the home page
 * instead of the one they were after.
 */
export async function requireSession(): Promise<SessionUser> {
  const session = await getSession();

  if (!session) {
    const store = await headers();
    const next = store.get(PATHNAME_HEADER) ?? '/';
    redirect(`/login?next=${encodeURIComponent(next)}`);
  }

  return session;
}
