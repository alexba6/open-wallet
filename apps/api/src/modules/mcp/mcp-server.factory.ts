import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Injectable, Logger } from '@nestjs/common';
import { ORPCError } from '@orpc/nest';
import { satisfies } from '../../shared/auth/roles.js';
import type { AccessTokenIdentity } from '../oauth/oauth-tokens.service.js';
import { CompositeTools } from './composite-tools.js';
import type { McpToolDefinition } from './mcp-tool.js';
import { registerPrompts } from './prompts.js';
import { ReadTools } from './read-tools.js';
import { ReferentialTools } from './referential-tools.js';
import { McpResources } from './resources.js';
import { WriteTools } from './write-tools.js';

const INSTRUCTIONS = `open-wallet tracks a household's net worth, kept in double-entry bookkeeping.
- All amounts are integers in cents. Responses also give the formatted value: quote that one to the user.
- Dates are formatted as YYYY-MM-DD, in the household's time zone.
- Real accounts (checking, savings, cards, loans) and categories (expenses, income) are two distinct families. A transfer between two real accounts is not an expense.
- The connection only acts on one household: call whoami when in doubt.`;

/**
 * Builds the MCP server for one request.
 *
 * One server per request, in stateless mode: nothing survives from one call to the
 * next, which lets the API run on several replicas without sharing sessions. Tools are
 * filtered by the token's scopes before they are even announced.
 */
@Injectable()
export class McpServerFactory {
  private readonly logger = new Logger(McpServerFactory.name);

  constructor(
    private readonly readTools: ReadTools,
    private readonly writeTools: WriteTools,
    private readonly compositeTools: CompositeTools,
    private readonly referentialTools: ReferentialTools,
    private readonly resources: McpResources,
  ) {}

  create(identity: AccessTokenIdentity): McpServer {
    const server = new McpServer(
      { name: 'open-wallet', version: '1.0.0' },
      { instructions: INSTRUCTIONS },
    );

    const granted = new Set(identity.scopes);
    const tools = [
      ...this.readTools.definitions(),
      ...this.writeTools.definitions(),
      ...this.compositeTools.definitions(),
      ...this.referentialTools.definitions(),
    ].filter(
      (tool) =>
        granted.has(tool.scope) && (!tool.minRole || satisfies(identity.role, tool.minRole)),
    );

    for (const tool of tools) {
      this.register(server, tool, identity);
    }

    if (granted.has('wallet:read')) {
      this.resources.register(server, identity);
    }

    registerPrompts(server, granted);

    return server;
  }

  private register(
    server: McpServer,
    tool: McpToolDefinition,
    identity: AccessTokenIdentity,
  ): void {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: { title: tool.title, ...tool.annotations },
      },
      async (input: Record<string, unknown>) => {
        try {
          const result = await tool.handler(input, identity);
          return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
        } catch (error) {
          return {
            isError: true,
            content: [{ type: 'text' as const, text: this.describe(tool, error) }],
          };
        }
      },
    );
  }

  /**
   * A business error (not found, conflict, refused write) is returned as is: its
   * message is written for the user and helps the model fix its call. Any other error
   * stays in the logs.
   */
  private describe(tool: McpToolDefinition, error: unknown): string {
    if (error instanceof ORPCError) {
      return error.message;
    }
    this.logger.error(
      `MCP tool ${tool.name} failed: ${error instanceof Error ? error.stack : String(error)}`,
    );
    return 'Internal error. Try again later.';
  }
}
