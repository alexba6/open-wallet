import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { RequestContextStorage } from '../../shared/context/request-context.js';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { SavedViewsService } from './saved-views.service.js';

function currentUserId(): string {
  const userId = RequestContextStorage.get()?.userId;
  if (!userId) {
    throw LedgerErrors.unauthorized();
  }
  return userId;
}

/** No prefix: `@Implement` already carries the path declared in the contract. */
@Controller()
export class SavedViewsController {
  constructor(private readonly views: SavedViewsService) {}

  @Implement(contract.savedViews.list)
  list() {
    return implement(contract.savedViews.list).handler(() => this.views.list(currentUserId()));
  }

  @Implement(contract.savedViews.create)
  create() {
    return implement(contract.savedViews.create).handler(({ input }) =>
      this.views.create(input, currentUserId()),
    );
  }

  @Implement(contract.savedViews.remove)
  remove() {
    return implement(contract.savedViews.remove).handler(({ input }) =>
      this.views.remove(input.id, currentUserId()),
    );
  }
}
