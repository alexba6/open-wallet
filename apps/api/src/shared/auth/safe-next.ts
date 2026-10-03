/**
 * Restricts the post-sign-in destination to an internal path.
 *
 * Without this filter, `?next=https://example.invalid` would turn the login route into
 * an open redirect: a legitimate-looking link to our domain would drop the user on a
 * third-party site, after authentication.
 */
export function safeNext(candidate: unknown): string {
  if (typeof candidate !== 'string') {
    return '/';
  }

  // `//example.tld` is a protocol-relative path: the browser sees a host in it.
  // `/\example.tld` is interpreted the same way by some of them.
  if (!candidate.startsWith('/') || candidate.startsWith('//') || candidate.startsWith('/\\')) {
    return '/';
  }

  // A control character would pave the way for header injection.
  for (const character of candidate) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      return '/';
    }
  }

  return candidate;
}
