import { randomUUID } from 'node:crypto';
import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { RequestContextStorage } from './request-context.js';

/**
 * Opens a context for each request.
 *
 * Placed before everything else: the authentication guard will put `userId` and
 * `tenantId` in it, and the `requestId` ends up in every log line.
 */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(request: Request, _response: Response, next: NextFunction): void {
    // pino-http has already set an identifier; it is reused so that application logs
    // and HTTP logs correlate.
    const requestId = (request as Request & { id?: string }).id ?? randomUUID();

    RequestContextStorage.run({ requestId }, () => next());
  }
}
