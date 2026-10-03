/**
 * Restricts the post-sign-in destination to an internal path.
 *
 * Without this filter, `/login?next=https://example.invalid` would turn the sign-in
 * screen into an open redirect: a legitimate-looking link to our domain would drop the
 * user on a third-party site, after authentication.
 *
 * The same check exists on the API side (`apps/api/src/shared/auth/safe-next.ts`) for
 * the SSO callback. Each door deserves its own lock: here `router.replace` follows the
 * parameter, there it is a `302`.
 */
export function safeNext(candidate: string | string[] | undefined): string {
  if (typeof candidate !== 'string') {
    return '/';
  }

  // `//example.tld` is a protocol-relative path: the browser sees a host in it.
  // `/\example.tld` is interpreted the same way by some of them.
  if (!candidate.startsWith('/') || candidate.startsWith('//') || candidate.startsWith('/\\')) {
    return '/';
  }

  // Going back to the sign-in screen would make a loop.
  if (candidate === '/login' || candidate.startsWith('/login?')) {
    return '/';
  }

  for (const character of candidate) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      return '/';
    }
  }

  return candidate;
}
