import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { All, Controller, Logger, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../../shared/auth/public.decorator.js';
import { RequestContextStorage } from '../../shared/context/request-context.js';
import { BodyTooLargeError, readBody } from '../../shared/http/read-body.js';
import { OAuthFacesService } from '../oauth/oauth-faces.service.js';
import { OAuthTokensService } from '../oauth/oauth-tokens.service.js';
import { McpServerFactory } from './mcp-server.factory.js';

/** The JSON-RPC messages of an MCP conversation stay small. */
const MAX_BODY_BYTES = 1024 * 1024;

function bearerToken(request: Request): string | null {
  const header = request.headers.authorization;
  const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  return match?.[1] ?? null;
}

function jsonRpcError(response: Response, status: number, code: number, message: string): void {
  response.status(status).json({ jsonrpc: '2.0', error: { code, message }, id: null });
}

/**
 * The MCP server, as stateless Streamable HTTP.
 *
 * Public as far as the session guard is concerned: the OAuth token authenticates here,
 * never the cookie. A call without a valid token gets a 401 pointing to the resource
 * metadata: that is what triggers, on the client side, discovery and then the
 * authorization flow.
 */
@Controller('mcp')
export class McpController {
  private readonly logger = new Logger(McpController.name);

  constructor(
    private readonly faces: OAuthFacesService,
    private readonly tokens: OAuthTokensService,
    private readonly servers: McpServerFactory,
  ) {}

  @Public()
  @Post()
  async handle(@Req() request: Request, @Res() response: Response): Promise<void> {
    const face = this.faces.forRequest(request);
    const token = bearerToken(request);
    const identity = token ? await this.tokens.verifyAccessToken(token, face.resource) : null;

    if (!identity) {
      // Body read before answering: otherwise the connection is cut under the client.
      await readBody(request, MAX_BODY_BYTES).catch(() => undefined);
      const challenge = [
        `Bearer resource_metadata="${face.origin}/.well-known/oauth-protected-resource/api/mcp"`,
        'scope="wallet:read wallet:write"',
        ...(token ? ['error="invalid_token"'] : []),
      ].join(', ');
      response.setHeader('WWW-Authenticate', challenge);
      jsonRpcError(
        response,
        401,
        -32001,
        token ? 'Invalid or expired token.' : 'Authentication required.',
      );
      return;
    }

    let body: unknown;
    try {
      body = JSON.parse(await readBody(request, MAX_BODY_BYTES));
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        jsonRpcError(response, 413, -32600, error.message);
        return;
      }
      jsonRpcError(response, 400, -32700, 'Invalid JSON.');
      return;
    }

    // The token sets up the context as a session would: household isolation and the
    // audit log apply without knowing anything about MCP.
    RequestContextStorage.patch({
      userId: identity.userId,
      tenantId: identity.tenantId,
      role: identity.role,
      via: `mcp · ${identity.clientName}`,
    });

    const server = this.servers.create(identity);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    response.on('close', () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, body);
    } catch (error) {
      this.logger.error(
        `MCP request failed: ${error instanceof Error ? error.stack : String(error)}`,
      );
      if (!response.headersSent) {
        jsonRpcError(response, 500, -32603, 'Internal error.');
      }
    }
  }

  /**
   * Being stateless, there is neither an SSE stream to open (GET) nor a session to
   * close (DELETE): the specification then calls for a 405.
   */
  @Public()
  @All()
  methodNotAllowed(@Res() response: Response): void {
    response.setHeader('Allow', 'POST');
    jsonRpcError(response, 405, -32000, 'Method not allowed: use POST.');
  }
}
