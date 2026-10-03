import { type INestApplication, RequestMethod } from '@nestjs/common';

/**
 * OAuth discovery documents served at the root of the domain, outside `/api`. Their
 * paths are set by RFC 8414 and RFC 9728.
 */
export const WELL_KNOWN_PATHS = [
  '.well-known/oauth-authorization-server',
  '.well-known/oauth-protected-resource',
  '.well-known/oauth-protected-resource/api/mcp',
] as const;

/**
 * The `/api` prefix carried by Nest, except for the discovery documents.
 *
 * Shared by `main.ts` and the tests that depend on it: an exclusion forgotten on one
 * side would make tests pass against an application that does not exist.
 */
export function applyGlobalPrefix(app: INestApplication): void {
  app.setGlobalPrefix('api', {
    exclude: WELL_KNOWN_PATHS.map((path) => ({ path, method: RequestMethod.GET })),
  });
}
