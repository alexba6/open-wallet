import { describe, expect, it } from 'vitest';
import { CimdFetchError, CimdFetcher, isBlockedAddress } from './cimd.fetcher.js';

describe('isBlockedAddress', () => {
  it('blocks private, local and reserved ranges', () => {
    for (const address of [
      '10.0.0.1',
      '172.22.0.20',
      '192.168.1.27',
      '127.0.0.1',
      '169.254.169.254',
      '100.96.128.8',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:10.0.0.1',
      '64:ff9b::ac16:14',
    ]) {
      expect(isBlockedAddress(address), address).toBe(true);
    }
  });

  it('lets a public address through', () => {
    expect(isBlockedAddress('160.79.104.10')).toBe(false);
    expect(isBlockedAddress('2606:4700::6815:9f2')).toBe(false);
    expect(isBlockedAddress('::ffff:160.79.104.10')).toBe(false);
  });

  it('blocks what is not an address', () => {
    expect(isBlockedAddress('example.invalid')).toBe(true);
  });
});

describe('CimdFetcher', () => {
  const fetcher = new CimdFetcher();

  it('refuses HTTP', async () => {
    await expect(
      fetcher.fetch(new URL('http://example.invalid/client.json')),
    ).rejects.toBeInstanceOf(CimdFetchError);
  });

  it('refuses a literal private IP address', async () => {
    await expect(fetcher.fetch(new URL('https://10.0.0.1/client.json'))).rejects.toBeInstanceOf(
      CimdFetchError,
    );
  });

  it('refuses a name that resolves to the loopback', async () => {
    await expect(fetcher.fetch(new URL('https://localhost/client.json'))).rejects.toBeInstanceOf(
      CimdFetchError,
    );
  });
});
