import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { AnyRole } from '../../shared/auth/roles.js';
import { OAuthConsentService } from './oauth-consent.service.js';
import { OAuthFacesService } from './oauth-faces.service.js';

/**
 * No prefix: `@Implement` already carries the path declared in the contract.
 *
 * `@AnyRole()` everywhere: granting, refusing or withdrawing access concerns the
 * account, not the active household. The right over the chosen household is checked by
 * the service, which also bounds the scopes to the role held there.
 */
@Controller()
export class OAuthConsentController {
  constructor(
    private readonly consent: OAuthConsentService,
    private readonly faces: OAuthFacesService,
  ) {}

  @AnyRole()
  @Implement(contract.oauth.getRequest)
  getRequest() {
    return implement(contract.oauth.getRequest).handler(({ input }) =>
      this.consent.getRequest(input.id),
    );
  }

  @AnyRole()
  @Implement(contract.oauth.approve)
  approve() {
    return implement(contract.oauth.approve).handler(({ input }) =>
      this.consent.approve(input.id, input.tenantId, input.scopes),
    );
  }

  @AnyRole()
  @Implement(contract.oauth.deny)
  deny() {
    return implement(contract.oauth.deny).handler(({ input }) => this.consent.deny(input.id));
  }

  @AnyRole()
  @Implement(contract.oauth.grants)
  grants() {
    return implement(contract.oauth.grants).handler(() => this.consent.listGrants());
  }

  @AnyRole()
  @Implement(contract.oauth.endpoints)
  endpoints() {
    return implement(contract.oauth.endpoints).handler(() => {
      const [, publicFace] = this.faces.all;
      return {
        publicUrl: publicFace?.resource ?? null,
        internalUrl: this.faces.internal.resource,
      };
    });
  }

  @AnyRole()
  @Implement(contract.oauth.revokeGrant)
  revokeGrant() {
    return implement(contract.oauth.revokeGrant).handler(({ input }) =>
      this.consent.revokeGrant(input.id),
    );
  }
}
