import { Module } from '@nestjs/common';
import { CimdFetcher } from './cimd.fetcher.js';
import { OAuthAuthorizationService } from './oauth-authorization.service.js';
import { OAuthClientsService } from './oauth-clients.service.js';
import { OAuthConsentController } from './oauth-consent.controller.js';
import { OAuthConsentService } from './oauth-consent.service.js';
import { OAuthFacesService } from './oauth-faces.service.js';
import { OAuthFlowStore } from './oauth-flow.store.js';
import { OAuthProtocolController } from './oauth-protocol.controller.js';
import { OAuthTokensService } from './oauth-tokens.service.js';
import { WellKnownController } from './well-known.controller.js';

/**
 * OAuth 2.1 authorization server for MCP clients.
 *
 * `OAuthTokensService` and `OAuthFacesService` are exported for the MCP server, which
 * validates access tokens against its own resource.
 */
@Module({
  controllers: [OAuthProtocolController, OAuthConsentController, WellKnownController],
  providers: [
    CimdFetcher,
    OAuthAuthorizationService,
    OAuthClientsService,
    OAuthConsentService,
    OAuthFacesService,
    OAuthFlowStore,
    OAuthTokensService,
  ],
  exports: [OAuthTokensService, OAuthFacesService],
})
export class OAuthModule {}
