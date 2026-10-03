import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Injectable } from '@nestjs/common';

/**
 * Reads a client metadata document (CIMD).
 *
 * The `client_id` of a CIMD client is a URL we are about to read: the client chooses
 * where the server connects. Without precautions, anyone could make the API query an
 * address of the internal network (SSRF). Hence, here:
 * - HTTPS only, redirects not followed;
 * - any private, loopback or reserved address refused, at connection time itself (DNS
 *   resolution is filtered, not merely checked beforehand, which would leave the door
 *   ajar to DNS rebinding);
 * - capped delay and size.
 *
 * An egress firewall may exclude private ranges as well: this is the application layer,
 * which holds whatever the hosting.
 */

const TIMEOUT_MS = 5_000;
const MAX_BYTES = 16 * 1024;

const BLOCKED = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  BLOCKED.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  BLOCKED.addSubnet(network, prefix, 'ipv6');
}

/**
 * `::ffff:a.b.c.d` is an IPv4 address disguised as IPv6: it is judged as the IPv4 it
 * carries. No `::ffff:0:0/96` rule in the BlockList for all that: Node also compares
 * IPv4 addresses against it, which would then all be blocked.
 */
const MAPPED_V4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i;

export function isBlockedAddress(address: string): boolean {
  const mapped = MAPPED_V4.exec(address)?.[1];
  if (mapped) {
    return isBlockedAddress(mapped);
  }

  const family = isIP(address);
  if (family === 0) {
    return true;
  }
  return BLOCKED.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

export class CimdFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CimdFetchError';
  }
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/** DNS resolution that refuses any forbidden address. */
function guardedLookup(hostname: string, options: object, callback: LookupCallback): void {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, []);
      return;
    }
    const list = addresses as LookupAddress[];
    const allowed = list.filter((entry) => !isBlockedAddress(entry.address));
    if (allowed.length === 0 || allowed.length !== list.length) {
      callback(
        Object.assign(new Error(`${hostname} resolves to a non-public address`), {
          code: 'EBLOCKED',
        }),
        [],
      );
      return;
    }
    if ((options as { all?: boolean }).all) {
      callback(null, allowed);
      return;
    }
    const [first] = allowed;
    callback(null, first?.address ?? '', first?.family);
  });
}

@Injectable()
export class CimdFetcher {
  /** Returns the document's JSON, or throws `CimdFetchError`. */
  async fetch(url: URL): Promise<unknown> {
    if (url.protocol !== 'https:') {
      throw new CimdFetchError('The document must be served over HTTPS.');
    }
    if (isIP(url.hostname) !== 0 && isBlockedAddress(url.hostname)) {
      throw new CimdFetchError('Non-public address.');
    }

    return new Promise((resolve, reject) => {
      const req = httpsRequest(
        url,
        {
          method: 'GET',
          headers: { accept: 'application/json' },
          lookup: guardedLookup as never,
          timeout: TIMEOUT_MS,
        },
        (response) => {
          if (response.statusCode !== 200) {
            response.resume();
            reject(new CimdFetchError(`Response ${response.statusCode ?? '?'} for ${url}.`));
            return;
          }

          const chunks: Buffer[] = [];
          let size = 0;

          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_BYTES) {
              req.destroy(new CimdFetchError('Document too large.'));
              return;
            }
            chunks.push(chunk);
          });

          response.on('end', () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            } catch {
              reject(new CimdFetchError('The document is not JSON.'));
            }
          });
        },
      );

      req.on('timeout', () => req.destroy(new CimdFetchError('Timed out.')));
      req.on('error', (error) =>
        reject(error instanceof CimdFetchError ? error : new CimdFetchError(error.message)),
      );
      req.end();
    });
  }
}
