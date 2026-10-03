/**
 * Rules on redirect addresses (`redirect_uri`).
 *
 * This is the most sensitive point of the protocol: the authorization code is sent to
 * that address. Compare too loosely, and it goes to a third party.
 */

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const MAX_REDIRECT_URI_LENGTH = 2000;

function parse(value: string): URL | null {
  if (value.length > MAX_REDIRECT_URI_LENGTH) {
    return null;
  }
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** Return to the machine itself: a native client such as Claude Code. */
export function isLoopbackRedirect(value: string): boolean {
  const url = parse(value);
  return url !== null && url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * An address a client is allowed to register.
 *
 * HTTPS everywhere, except the loopback over HTTP (RFC 8252): the traffic does not
 * leave the machine. No fragment (forbidden by RFC 6749), no credentials in the URL, no
 * custom application scheme: no known MCP client needs them, and each would be one more
 * attack surface.
 */
export function isAcceptableRedirectUri(value: string): boolean {
  const url = parse(value);

  if (!url || url.hash || url.username || url.password) {
    return false;
  }

  return url.protocol === 'https:' || isLoopbackRedirect(value);
}

/**
 * Does the request target a registered address?
 *
 * Exact comparison, with one exception: for the loopback, the port is ignored. A native
 * client listens on an ephemeral port that changes with every session (RFC 8252,
 * section 7.3); Claude Code registers `http://localhost/callback` then shows up on
 * `http://localhost:3118/callback`.
 */
export function matchesRegisteredRedirect(
  requested: string,
  registered: readonly string[],
): boolean {
  if (!isAcceptableRedirectUri(requested)) {
    return false;
  }

  if (registered.includes(requested)) {
    return true;
  }

  if (!isLoopbackRedirect(requested)) {
    return false;
  }

  const target = new URL(requested);

  return registered.some((candidate) => {
    if (!isLoopbackRedirect(candidate)) {
      return false;
    }
    const allowed = new URL(candidate);
    return (
      allowed.hostname === target.hostname &&
      allowed.pathname === target.pathname &&
      allowed.search === target.search
    );
  });
}

/** Adds parameters to the redirect address, without overwriting its own query. */
export function withParams(
  redirectUri: string,
  params: Record<string, string | undefined>,
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}
