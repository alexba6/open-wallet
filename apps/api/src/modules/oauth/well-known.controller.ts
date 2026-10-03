import { Controller, Get, Req, Res } from '@nestjs/common';
import { OAUTH_SCOPES } from '@open-wallet/contracts';
import type { Request, Response } from 'express';
import { Public } from '../../shared/auth/public.decorator.js';
import { MCP_RESOURCE_PATH, OFFLINE_ACCESS } from './oauth.constants.js';
import { OAuthFacesService } from './oauth-faces.service.js';

/**
 * Discovery documents, at the root of the domain.
 *
 * Their paths are imposed by the RFCs and do not go under `/api`: a client computes the
 * metadata address from the issuer, with no way to guess a prefix. `global-prefix.ts`
 * excludes them from the prefix.
 *
 * Each document depends on the face of the request: served on the public address, it
 * only speaks of that one.
 */
@Controller('.well-known')
export class WellKnownController {
  constructor(private readonly faces: OAuthFacesService) {}

  /** Authorization server metadata (RFC 8414). */
  @Public()
  @Get('oauth-authorization-server')
  authorizationServer(@Req() request: Request, @Res() response: Response): void {
    const face = this.faces.forRequest(request);

    this.send(response, {
      issuer: face.issuer,
      authorization_endpoint: this.faces.authorizationEndpoint,
      token_endpoint: `${face.origin}/api/oauth/token`,
      registration_endpoint: `${face.origin}/api/oauth/register`,
      revocation_endpoint: `${face.origin}/api/oauth/revoke`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      // Public clients only. Claude only picks CIMD if `none` is listed here in
      // addition to `client_id_metadata_document_supported`.
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      // `offline_access` listed: Claude then adds it to its request to obtain a refresh
      // token.
      scopes_supported: [...OAUTH_SCOPES, OFFLINE_ACCESS],
      authorization_response_iss_parameter_supported: true,
    });
  }

  /**
   * Protected resource metadata (RFC 9728), under the two paths clients try. The 401 of
   * `/api/mcp` points to the long form.
   */
  @Public()
  @Get(['oauth-protected-resource', `oauth-protected-resource${MCP_RESOURCE_PATH}`])
  protectedResource(@Req() request: Request, @Res() response: Response): void {
    const face = this.faces.forRequest(request);

    this.send(response, {
      resource: face.resource,
      // Claude only uses the first entry.
      authorization_servers: [face.issuer],
      scopes_supported: [...OAUTH_SCOPES],
      bearer_methods_supported: ['header'],
      resource_name: 'open-wallet',
    });
  }

  private send(response: Response, body: object): void {
    response.setHeader('Cache-Control', 'public, max-age=300');
    response.status(200).json(body);
  }
}
