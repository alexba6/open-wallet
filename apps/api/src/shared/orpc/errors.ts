import { ORPCError } from '@orpc/nest';

/**
 * Error factories aligned with the statuses declared in the contract.
 *
 * oRPC only knows a default status for its standard codes: a `new
 * ORPCError('UNPROCESSABLE')` would come out as a 500 while the contract announces 422.
 * Centralizing the mapping here spares every caller from having to remember it — and
 * get it wrong.
 */
export const LedgerErrors = {
  notFound: (message: string) => new ORPCError('NOT_FOUND', { status: 404, message }),
  conflict: (message: string) => new ORPCError('CONFLICT', { status: 409, message }),
  unprocessable: (message: string) => new ORPCError('UNPROCESSABLE', { status: 422, message }),
  unauthorized: (message = 'Missing or expired session') =>
    new ORPCError('UNAUTHORIZED', { status: 401, message }),
  forbidden: (message: string) => new ORPCError('FORBIDDEN', { status: 403, message }),
};
