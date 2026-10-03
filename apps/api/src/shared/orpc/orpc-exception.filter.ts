import { type ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import { ORPCError } from '@orpc/nest';
import type { Response } from 'express';

/**
 * Translates an `ORPCError` thrown outside the oRPC pipeline.
 *
 * Nest guards and interceptors run before the oRPC handler: an error thrown there would
 * escape its serialization and come out as a 500, whereas the client expects a typed
 * error code. `toJSON()` produces exactly the format oRPC itself would produce — the
 * protocol is not reinvented.
 */
@Catch(ORPCError)
export class ORPCExceptionFilter implements ExceptionFilter<ORPCError<string, unknown>> {
  catch(exception: ORPCError<string, unknown>, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    response.status(exception.status).json(exception.toJSON());
  }
}
