import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { MerchantsService } from './merchants.service.js';

/** No prefix: `@Implement` already carries the path declared in the contract. */
@Controller()
export class MerchantsController {
  constructor(private readonly merchants: MerchantsService) {}

  @Implement(contract.merchants.list)
  list() {
    return implement(contract.merchants.list).handler(({ input }) => this.merchants.list(input));
  }

  @Implement(contract.merchants.get)
  get() {
    return implement(contract.merchants.get).handler(({ input }) => this.merchants.get(input.id));
  }

  @Implement(contract.merchants.create)
  create() {
    return implement(contract.merchants.create).handler(({ input }) =>
      this.merchants.create(input),
    );
  }

  @Implement(contract.merchants.update)
  update() {
    return implement(contract.merchants.update).handler(({ input }) =>
      this.merchants.update(input),
    );
  }

  @Implement(contract.merchants.addAlias)
  addAlias() {
    return implement(contract.merchants.addAlias).handler(({ input }) =>
      this.merchants.addAlias(input.id, input.pattern),
    );
  }

  @Implement(contract.merchants.merge)
  merge() {
    return implement(contract.merchants.merge).handler(({ input }) =>
      this.merchants.merge(input.id, input.intoId),
    );
  }

  @Implement(contract.merchants.remove)
  remove() {
    return implement(contract.merchants.remove).handler(({ input }) =>
      this.merchants.remove(input.id),
    );
  }
}
