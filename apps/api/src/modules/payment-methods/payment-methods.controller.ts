import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { RequestContextStorage } from '../../shared/context/request-context.js';
import { PaymentMethodsService } from './payment-methods.service.js';

/** No prefix: `@Implement` already carries the path declared in the contract. */
@Controller()
export class PaymentMethodsController {
  constructor(private readonly methods: PaymentMethodsService) {}

  @Implement(contract.paymentMethods.list)
  list() {
    return implement(contract.paymentMethods.list).handler(({ input }) =>
      this.methods.list(input.includeArchived),
    );
  }

  @Implement(contract.paymentMethods.create)
  create() {
    return implement(contract.paymentMethods.create).handler(({ input }) =>
      this.methods.create(input, RequestContextStorage.requireUserId()),
    );
  }

  @Implement(contract.paymentMethods.update)
  update() {
    return implement(contract.paymentMethods.update).handler(({ input }) =>
      this.methods.update(input),
    );
  }

  @Implement(contract.paymentMethods.archive)
  archive() {
    return implement(contract.paymentMethods.archive).handler(({ input }) =>
      this.methods.archive(input.id, input.archived),
    );
  }
}
