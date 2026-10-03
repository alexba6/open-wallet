import { Controller, Get, Logger, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../../shared/auth/public.decorator.js';
import { BodyTooLargeError, mediaType, readBody } from '../../shared/http/read-body.js';
import { OAuthProtocolError } from './oauth.errors.js';
import { OAuthAuthorizationService } from './oauth-authorization.service.js';
import { OAuthClientsService } from './oauth-clients.service.js';
import { OAuthFacesService } from './oauth-faces.service.js';
import { OAuthTokensService } from './oauth-tokens.service.js';

/** Query parameters, reduced to their simple values: a repeated parameter is ignored. */
function singleValues(source: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(source).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** A form where each field appears only once (RFC 6749, 3.1). */
function parseForm(body: string): Record<string, string> {
  const params = new URLSearchParams(body);
  const result: Record<string, string> = {};
  for (const key of new Set(params.keys())) {
    if (params.getAll(key).length > 1) {
      throw new OAuthProtocolError('invalid_request', `Repeated parameter: ${key}.`);
    }
    result[key] = params.get(key) ?? '';
  }
  return result;
}

/**
 * The OAuth protocol itself.
 *
 * Outside the oRPC contract, like the SSO redirects: `/authorize` is consumed by
 * changing the browser's URL, `/token` and `/revoke` receive `x-www-form-urlencoded`,
 * and the responses have the shape imposed by the RFCs, not that of our errors.
 *
 * All these routes are public as far as the guard is concerned: the protocol
 * authenticates (PKCE, code, token), not the session.
 */
@Controller('oauth')
export class OAuthProtocolController {
  private readonly logger = new Logger(OAuthProtocolController.name);

  constructor(
    private readonly authorization: OAuthAuthorizationService,
    private readonly clients: OAuthClientsService,
    private readonly tokens: OAuthTokensService,
    private readonly faces: OAuthFacesService,
  ) {}

  @Public()
  @Get('authorize')
  async authorize(@Req() request: Request, @Res() response: Response): Promise<void> {
    const outcome = await this.authorization.authorize(
      singleValues(request.query as Record<string, unknown>),
    );

    switch (outcome.kind) {
      case 'consent':
        // The consent screen is served by the front end, on the internal address: if
        // signing in is needed first, it takes care of it.
        response.redirect(
          302,
          `${this.faces.internal.origin}/oauth/consent?request=${encodeURIComponent(outcome.requestId)}`,
        );
        return;
      case 'redirect':
        response.redirect(302, outcome.location);
        return;
      case 'page':
        response.status(outcome.status).type('text/plain; charset=utf-8').send(outcome.message);
        return;
    }
  }

  @Public()
  @Post('token')
  async token(@Req() request: Request, @Res() response: Response): Promise<void> {
    await this.respond(response, 200, async () => {
      const params = await this.readForm(request);
      return this.authorization.exchange(params);
    });
  }

  /** Revocation (RFC 7009): always 200, whether the token exists or not. */
  @Public()
  @Post('revoke')
  async revoke(@Req() request: Request, @Res() response: Response): Promise<void> {
    await this.respond(response, 200, async () => {
      const params = await this.readForm(request);
      if (!params.token) {
        throw new OAuthProtocolError('invalid_request', 'token missing.');
      }
      const client = params.client_id ? await this.clients.findByClientId(params.client_id) : null;
      if (!client) {
        throw new OAuthProtocolError('invalid_client', 'Unknown client.');
      }
      await this.tokens.revokeToken(params.token, client.id);
      return {};
    });
  }

  /** Dynamic client registration (RFC 7591), en JSON. */
  @Public()
  @Post('register')
  async register(@Req() request: Request, @Res() response: Response): Promise<void> {
    await this.respond(response, 201, async () => {
      const raw = await readBody(request);
      if (mediaType(request) !== 'application/json') {
        throw new OAuthProtocolError('invalid_client_metadata', 'JSON body expected.');
      }
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        throw new OAuthProtocolError('invalid_client_metadata', 'Unreadable JSON.');
      }
      return this.clients.register(body);
    });
  }

  private async readForm(request: Request): Promise<Record<string, string>> {
    // Read before any check: answering without having consumed the body would cut the
    // connection under the client.
    const body = await readBody(request);
    if (mediaType(request) !== 'application/x-www-form-urlencoded') {
      throw new OAuthProtocolError(
        'invalid_request',
        'Body expected as application/x-www-form-urlencoded.',
      );
    }
    return parseForm(body);
  }

  /**
   * JSON response never cached (RFC 6749, 5.1), errors in the standard format. Any
   * other exception becomes a `server_error` without details: the internal message
   * stays in the logs.
   */
  private async respond(
    response: Response,
    status: number,
    work: () => Promise<unknown>,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Pragma', 'no-cache');

    try {
      response.status(status).json(await work());
    } catch (error) {
      if (error instanceof OAuthProtocolError) {
        response.status(error.status).json(error.toJSON());
        return;
      }
      if (error instanceof BodyTooLargeError) {
        response.status(413).json({ error: 'invalid_request', error_description: error.message });
        return;
      }
      this.logger.error(
        `OAuth protocol error: ${error instanceof Error ? error.stack : String(error)}`,
      );
      response.status(500).json({ error: 'server_error', error_description: 'Internal error.' });
    }
  }
}
