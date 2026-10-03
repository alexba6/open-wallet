import type { Request } from 'express';

export class BodyTooLargeError extends Error {
  constructor() {
    super('Request body too large.');
    this.name = 'BodyTooLargeError';
  }
}

/**
 * Reads the raw body of a request.
 *
 * The API starts without a body-parser (oRPC reads the body itself): the few routes
 * outside the contract that need a body — the OAuth protocol — read it here, with a
 * cap.
 */
export async function readBody(request: Request, limitBytes = 16 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > limitBytes) {
      throw new BodyTooLargeError();
    }
    chunks.push(buffer);
  }

  return Buffer.concat(chunks).toString('utf8');
}

/** Content type without its parameters (`; charset=utf-8`), in lowercase. */
export function mediaType(request: Request): string {
  return (request.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}
