import type { CookieOptions, Request, Response } from 'express';

const COOKIE_NAME = 'sid';

/**
 * The session cookie, in a single place.
 *
 * `httpOnly`: inaccessible to JavaScript, hence out of reach of an XSS. `sameSite:
 * lax`: survives the redirect back from the OIDC provider while blocking cross-site
 * requests. `secure` as soon as we are no longer local. Signed: a forged identifier is
 * rejected without even querying Redis.
 */
function options(secure: boolean, maxAgeSeconds: number): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    signed: true,
    path: '/',
    maxAge: maxAgeSeconds * 1000,
  };
}

export const SESSION_COOKIE = {
  name: COOKIE_NAME,

  read(request: Request): string | undefined {
    const value = request.signedCookies?.[COOKIE_NAME];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  },

  set(response: Response, sessionId: string, secure: boolean, maxAgeSeconds: number): void {
    response.cookie(COOKIE_NAME, sessionId, options(secure, maxAgeSeconds));
  },

  clear(response: Response, secure: boolean): void {
    response.clearCookie(COOKIE_NAME, { ...options(secure, 0), maxAge: undefined });
  },
};
