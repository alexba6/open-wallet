import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { RequestContextStorage } from '../../shared/context/request-context.js';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { AccountsService } from './accounts.service.js';

/** No prefix: `@Implement` already carries the path declared in the contract. */
@Controller()
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Implement(contract.accounts.list)
  list() {
    return implement(contract.accounts.list).handler(({ input }) => this.accounts.list(input));
  }

  @Implement(contract.accounts.get)
  get() {
    return implement(contract.accounts.get).handler(({ input }) => this.accounts.get(input.id));
  }

  @Implement(contract.accounts.categories)
  categories() {
    return implement(contract.accounts.categories).handler(({ input }) =>
      this.accounts.categoryTree(input.includeArchived),
    );
  }

  @Implement(contract.accounts.create)
  create() {
    return implement(contract.accounts.create).handler(({ input }) => {
      const userId = RequestContextStorage.get()?.userId;
      if (!userId) {
        throw LedgerErrors.unauthorized();
      }
      return this.accounts.create(input, userId);
    });
  }

  @Implement(contract.accounts.update)
  update() {
    return implement(contract.accounts.update).handler(({ input }) => this.accounts.update(input));
  }

  @Implement(contract.accounts.archive)
  archive() {
    return implement(contract.accounts.archive).handler(({ input }) =>
      this.accounts.archive(input.id, input.archived),
    );
  }
}
