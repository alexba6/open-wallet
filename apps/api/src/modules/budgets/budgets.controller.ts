import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { BudgetsService } from './budgets.service.js';

/** No prefix: `@Implement` already carries the path declared in the contract. */
@Controller()
export class BudgetsController {
  constructor(private readonly budgets: BudgetsService) {}

  @Implement(contract.budgets.list)
  list() {
    return implement(contract.budgets.list).handler(({ input }) =>
      this.budgets.list(input.includeInactive),
    );
  }

  @Implement(contract.budgets.get)
  get() {
    return implement(contract.budgets.get).handler(({ input }) => this.budgets.get(input.id));
  }

  @Implement(contract.budgets.create)
  create() {
    return implement(contract.budgets.create).handler(({ input }) => this.budgets.create(input));
  }

  @Implement(contract.budgets.update)
  update() {
    return implement(contract.budgets.update).handler(({ input }) => this.budgets.update(input));
  }

  @Implement(contract.budgets.remove)
  remove() {
    return implement(contract.budgets.remove).handler(({ input }) => this.budgets.remove(input.id));
  }
}
