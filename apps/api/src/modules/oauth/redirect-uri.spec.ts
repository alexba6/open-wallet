import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyPkce } from './crypto.js';
import {
  isAcceptableRedirectUri,
  isLoopbackRedirect,
  matchesRegisteredRedirect,
  withParams,
} from './redirect-uri.js';

describe('isAcceptableRedirectUri', () => {
  it('accepts HTTPS and the loopback over HTTP', () => {
    expect(isAcceptableRedirectUri('https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(isAcceptableRedirectUri('http://localhost/callback')).toBe(true);
    expect(isAcceptableRedirectUri('http://127.0.0.1:3118/callback')).toBe(true);
    expect(isAcceptableRedirectUri('http://[::1]:3118/callback')).toBe(true);
  });

  it('refuses HTTP outside the loopback', () => {
    expect(isAcceptableRedirectUri('http://example.invalid/callback')).toBe(false);
    expect(isAcceptableRedirectUri('http://localhost.example.invalid/callback')).toBe(false);
  });

  it('refuses fragments, credentials and custom schemes', () => {
    expect(isAcceptableRedirectUri('https://example.invalid/cb#x')).toBe(false);
    expect(isAcceptableRedirectUri('https://user:pw@example.invalid/cb')).toBe(false);
    expect(isAcceptableRedirectUri('myapp://callback')).toBe(false);
    expect(isAcceptableRedirectUri('javascript:alert(1)')).toBe(false);
    expect(isAcceptableRedirectUri('not a url')).toBe(false);
  });
});

describe('matchesRegisteredRedirect', () => {
  const claudeCode = ['http://localhost/callback', 'http://127.0.0.1/callback'];

  it('compares HTTPS addresses exactly', () => {
    const registered = ['https://claude.ai/api/mcp/auth_callback'];
    expect(matchesRegisteredRedirect('https://claude.ai/api/mcp/auth_callback', registered)).toBe(
      true,
    );
    expect(matchesRegisteredRedirect('https://claude.ai/api/mcp/auth_callback/', registered)).toBe(
      false,
    );
    expect(matchesRegisteredRedirect('https://claude.ai/other', registered)).toBe(false);
    expect(
      matchesRegisteredRedirect(
        'https://claude.ai.example.invalid/api/mcp/auth_callback',
        registered,
      ),
    ).toBe(false);
  });

  it('ignores the loopback port, and only that', () => {
    expect(matchesRegisteredRedirect('http://localhost:3118/callback', claudeCode)).toBe(true);
    expect(matchesRegisteredRedirect('http://127.0.0.1:51000/callback', claudeCode)).toBe(true);
    expect(matchesRegisteredRedirect('http://localhost:3118/other', claudeCode)).toBe(false);
    expect(matchesRegisteredRedirect('http://[::1]:3118/callback', claudeCode)).toBe(false);
  });

  it('does not extend the port tolerance to HTTPS', () => {
    expect(
      matchesRegisteredRedirect('https://claude.ai:8443/api/mcp/auth_callback', [
        'https://claude.ai/api/mcp/auth_callback',
      ]),
    ).toBe(false);
  });

  it('isLoopbackRedirect is not fooled by a subdomain', () => {
    expect(isLoopbackRedirect('http://localhost.example.invalid/')).toBe(false);
    expect(isLoopbackRedirect('https://localhost/')).toBe(false);
  });
});

describe('withParams', () => {
  it('keeps the existing query', () => {
    const url = withParams('https://example.invalid/cb?keep=1', { code: 'abc', state: undefined });
    expect(url).toBe('https://example.invalid/cb?keep=1&code=abc');
  });
});

describe('verifyPkce', () => {
  const verifier = 'a'.repeat(43);
  const challenge = createHash('sha256').update(verifier).digest('base64url');

  it('accepts the right verifier', () => {
    expect(verifyPkce(verifier, challenge)).toBe(true);
  });

  it('refuses another verifier, or a malformed one', () => {
    expect(verifyPkce('b'.repeat(43), challenge)).toBe(false);
    expect(verifyPkce('court', challenge)).toBe(false);
    expect(verifyPkce(challenge, challenge)).toBe(false);
  });
});
