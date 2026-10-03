import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { ReconciliationsService } from './reconciliations.service.js';

/** No prefix: `@Implement` already carries the path declared in the contract. */
@Controller()
export class ReconciliationsController {
  constructor(private readonly reconciliations: ReconciliationsService) {}

  @Implement(contract.reconciliations.list)
  list() {
    return implement(contract.reconciliations.list).handler(({ input }) =>
      this.reconciliations.list(input.accountId),
    );
  }

  @Implement(contract.reconciliations.create)
  create() {
    return implement(contract.reconciliations.create).handler(({ input }) =>
      this.reconciliations.create(input),
    );
  }

  @Implement(contract.reconciliations.adjust)
  adjust() {
    return implement(contract.reconciliations.adjust).handler(({ input }) =>
      this.reconciliations.adjust(input.id),
    );
  }
}
