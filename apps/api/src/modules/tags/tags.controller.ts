import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { TagsService } from './tags.service.js';

/** No prefix: `@Implement` already carries the path declared in the contract. */
@Controller()
export class TagsController {
  constructor(private readonly tags: TagsService) {}

  @Implement(contract.tags.list)
  list() {
    return implement(contract.tags.list).handler(() => this.tags.list());
  }

  @Implement(contract.tags.create)
  create() {
    return implement(contract.tags.create).handler(({ input }) => this.tags.create(input));
  }

  @Implement(contract.tags.update)
  update() {
    return implement(contract.tags.update).handler(({ input }) => this.tags.update(input));
  }

  @Implement(contract.tags.remove)
  remove() {
    return implement(contract.tags.remove).handler(({ input }) => this.tags.remove(input.id));
  }

  @Implement(contract.tags.forTransaction)
  forTransaction() {
    return implement(contract.tags.forTransaction).handler(({ input }) =>
      this.tags.forTransaction(input.id),
    );
  }

  @Implement(contract.tags.setForTransaction)
  setForTransaction() {
    return implement(contract.tags.setForTransaction).handler(({ input }) =>
      this.tags.setForTransaction(input.id, input.tagIds),
    );
  }
}
