import { AsyncLocalStorage } from 'node:async_hooks';
import type { AuthMethod, MembershipRole } from '@open-wallet/contracts';

/**
 * Context carried by the current request.
 *
 * `tenantId` is what makes multi-household isolation possible without passing it as a
 * parameter through the whole stack. The Prisma scoping extension reads it here and
 * throws if it is missing: a request without a context must fail loudly, never return
 * the data of the household next door.
 */
export interface RequestContext {
  requestId: string;
  sessionId?: string;
  userId?: string;
  tenantId?: string;
  /**
   * The user's role *in the active household*, re-read on every request by the guard:
   * it is not in the session, so that a withdrawn right takes effect immediately rather
   * than when the cookie expires.
   */
  role?: MembershipRole;
  /** Method that opened the current session — `/auth/me` returns it to the front end. */
  authMethod?: AuthMethod;
  /**
   * Channel of a request that does not come from the application (`mcp · Claude`), for
   * the audit log.
   */
  via?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const RequestContextStorage = {
  run<T>(context: RequestContext, callback: () => T): T {
    return storage.run(context, callback);
  },

  get(): RequestContext | undefined {
    return storage.getStore();
  },

  /** Completes the context in place — used by the guard once the session is resolved. */
  patch(values: Partial<RequestContext>): void {
    const current = storage.getStore();
    if (current) {
      Object.assign(current, values);
    }
  },

  requireTenantId(): string {
    const tenantId = storage.getStore()?.tenantId;
    if (!tenantId) {
      throw new Error(
        'No tenant in the request context: request outside a session, or middleware not applied.',
      );
    }
    return tenantId;
  },

  requireUserId(): string {
    const userId = storage.getStore()?.userId;
    if (!userId) {
      throw new Error('No user in the request context.');
    }
    return userId;
  },
};
