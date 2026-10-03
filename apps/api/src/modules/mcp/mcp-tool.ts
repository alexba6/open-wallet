import type { MembershipRole, OAuthScope } from '@open-wallet/contracts';
import type { ZodRawShape } from 'zod';
import type { AccessTokenIdentity } from '../oauth/oauth-tokens.service.js';

/**
 * Behaviour announced to the MCP client (MCP specification, `ToolAnnotations`).
 *
 * Claude uses it to decide what deserves a confirmation: a `destructiveHint` tool makes
 * it ask for the user's approval.
 */
export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/**
 * A tool of the MCP server.
 *
 * `scope` decides whether it is present: a tool the token does not allow does not even
 * appear in `tools/list`. The client only sees what it is entitled to call.
 */
export interface McpToolDefinition<Shape extends ZodRawShape = ZodRawShape> {
  name: string;
  title: string;
  description: string;
  scope: OAuthScope;
  /**
   * oRPC contract procedures this tool makes accessible (`transactions.list`…). The
   * exhaustiveness test uses it: every procedure must be covered by a tool or
   * explicitly excluded.
   */
  covers: readonly string[];
  /**
   * Role required in the household when the scope is not enough: the matching API route
   * asks for it with `@RequireRole`, which the session guard enforces and which
   * therefore has to be reproduced here.
   */
  minRole?: MembershipRole;
  inputSchema: Shape;
  annotations: McpToolAnnotations;
  handler: (input: Record<string, unknown>, identity: AccessTokenIdentity) => Promise<unknown>;
}

/** Typing helper: keeps argument inference from the schema. */
export function defineTool<Shape extends ZodRawShape>(
  definition: Omit<McpToolDefinition<Shape>, 'handler'> & {
    handler: (
      input: { [K in keyof Shape]: Shape[K] extends { _output: infer O } ? O : never },
      identity: AccessTokenIdentity,
    ) => Promise<unknown>;
  },
): McpToolDefinition {
  return definition as unknown as McpToolDefinition;
}

/** An amount in cents, made readable next to its exact value. */
export function money(cents: number, currency = 'EUR'): string {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(cents / 100);
}
