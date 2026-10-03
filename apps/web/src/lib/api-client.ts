import { contract } from '@open-wallet/contracts';
import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import type { JsonifiedClient } from '@orpc/openapi-client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';

/**
 * API client typed from the shared contract.
 *
 * Relative origin: Next rewrites /api/* to Nest in development, the reverse proxy does
 * the same in production. The front end therefore never knows the address of the API,
 * and the session cookie travels without any CORS configuration.
 */
const link = new OpenAPILink(contract, {
  url:
    typeof window === 'undefined'
      ? `${process.env.API_ORIGIN ?? 'http://localhost:3001'}/api`
      : `${window.location.origin}/api`,
  fetch: (request, init) =>
    globalThis.fetch(request, {
      ...init,
      // The session cookie is httpOnly and set by Nest on the same origin.
      credentials: 'include',
    }),
});

export const api: JsonifiedClient<ContractRouterClient<typeof contract>> = createORPCClient(link);
