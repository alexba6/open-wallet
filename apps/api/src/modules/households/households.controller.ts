import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { AnyRole } from '../../shared/auth/roles.js';
import { HouseholdsService } from './households.service.js';

/**
 * No prefix: `@Implement` already carries the path declared in the contract.
 *
 * `@AnyRole()` everywhere: none of these routes writes to a household's ledger. A
 * read-only account must be able to create *its own* household, switch to it, and leave
 * the one it was put in.
 */
@Controller()
export class HouseholdsController {
  constructor(private readonly households: HouseholdsService) {}

  @AnyRole()
  @Implement(contract.households.create)
  create() {
    return implement(contract.households.create).handler(({ input }) =>
      this.households.create(input),
    );
  }

  @AnyRole()
  @Implement(contract.households.switch)
  switch() {
    return implement(contract.households.switch).handler(({ input }) =>
      this.households.switch(input.tenantId),
    );
  }

  @AnyRole()
  @Implement(contract.households.leave)
  leave() {
    return implement(contract.households.leave).handler(({ input }) =>
      this.households.leave(input.tenantId),
    );
  }
}
