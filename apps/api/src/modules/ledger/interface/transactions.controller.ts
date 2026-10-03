import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { RequestContextStorage } from '../../../shared/context/request-context.js';
import { LedgerErrors } from '../../../shared/orpc/errors.js';
import { LedgerService } from '../application/ledger.service.js';

function currentUserId(): string {
  const userId = RequestContextStorage.get()?.userId;
  if (!userId) {
    throw LedgerErrors.unauthorized();
  }
  return userId;
}

/** No prefix: `@Implement` already carries the path declared in the contract. */
@Controller()
export class TransactionsController {
  constructor(private readonly ledger: LedgerService) {}

  @Implement(contract.transactions.list)
  list() {
    return implement(contract.transactions.list).handler(({ input }) => this.ledger.list(input));
  }

  @Implement(contract.transactions.get)
  get() {
    return implement(contract.transactions.get).handler(({ input }) => this.ledger.get(input.id));
  }

  @Implement(contract.transactions.create)
  create() {
    return implement(contract.transactions.create).handler(({ input }) =>
      this.ledger.create(input, currentUserId()),
    );
  }

  @Implement(contract.transactions.update)
  update() {
    return implement(contract.transactions.update).handler(({ input }) =>
      this.ledger.update(input, currentUserId()),
    );
  }

  @Implement(contract.transactions.remove)
  remove() {
    return implement(contract.transactions.remove).handler(({ input }) =>
      this.ledger.remove(input.id, currentUserId()),
    );
  }

  @Implement(contract.transactions.transfer)
  transfer() {
    return implement(contract.transactions.transfer).handler(({ input }) =>
      this.ledger.transfer(input, currentUserId()),
    );
  }
}
