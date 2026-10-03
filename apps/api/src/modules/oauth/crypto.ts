import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** 256 bits of randomness, in base64url: request identifiers, codes, tokens. */
export function randomToken(prefix = ''): string {
  return `${prefix}${randomBytes(32).toString('base64url')}`;
}

/**
 * What is stored in place of a code or a token. A leak of the database or of Redis
 * therefore yields no usable secret.
 */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

/** RFC 7636: 43 to 128 characters among [A-Za-z0-9-._~]. */
const VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;

/** Checks PKCE with S256, the only accepted method. */
export function verifyPkce(codeVerifier: string, codeChallenge: string): boolean {
  if (!VERIFIER_PATTERN.test(codeVerifier)) {
    return false;
  }

  const computed = Buffer.from(sha256(codeVerifier));
  const expected = Buffer.from(codeChallenge);

  return computed.length === expected.length && timingSafeEqual(computed, expected);
}
