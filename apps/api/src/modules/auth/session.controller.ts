import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { ProvisioningService } from '../../shared/auth/provisioning.service.js';
import { RequestContextStorage } from '../../shared/context/request-context.js';
import { LedgerErrors } from '../../shared/orpc/errors.js';

/**
 * Controller without a prefix — `@Implement` already carries the path declared in the
 * contract (`/auth/me`). A `@Controller('auth')` would produce `/api/auth/auth/me`.
 * This is why oRPC routes and browser redirects live in two separate controllers.
 */
@Controller()
export class SessionController {
  constructor(private readonly provisioning: ProvisioningService) {}

  @Implement(contract.auth.me)
  me() {
    return implement(contract.auth.me).handler(async () => {
      const context = RequestContextStorage.get();

      if (!context?.userId || !context.tenantId || !context.authMethod) {
        throw LedgerErrors.unauthorized();
      }

      return this.provisioning.describeSession(
        context.userId,
        context.tenantId,
        context.authMethod,
      );
    });
  }
}
