import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { ProductsService } from './products.service.js';
import { ReceiptItemsService } from './receipt-items.service.js';

/** No prefix: `@Implement` already carries the path declared in the contract. */
@Controller()
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Implement(contract.products.list)
  list() {
    return implement(contract.products.list).handler(({ input }) => this.products.list(input));
  }

  @Implement(contract.products.get)
  get() {
    return implement(contract.products.get).handler(({ input }) => this.products.get(input.id));
  }

  @Implement(contract.products.priceHistory)
  priceHistory() {
    return implement(contract.products.priceHistory).handler(({ input }) =>
      this.products.priceHistory(input.id),
    );
  }

  @Implement(contract.products.merge)
  merge() {
    return implement(contract.products.merge).handler(({ input }) =>
      this.products.merge(input.id, input.intoId),
    );
  }

  @Implement(contract.products.create)
  create() {
    return implement(contract.products.create).handler(({ input }) => this.products.create(input));
  }

  @Implement(contract.products.update)
  update() {
    return implement(contract.products.update).handler(({ input }) => this.products.update(input));
  }

  @Implement(contract.products.remove)
  remove() {
    return implement(contract.products.remove).handler(({ input }) =>
      this.products.remove(input.id),
    );
  }
}

@Controller()
export class ReceiptItemsController {
  constructor(private readonly items: ReceiptItemsService) {}

  @Implement(contract.receiptItems.list)
  list() {
    return implement(contract.receiptItems.list).handler(({ input }) => this.items.list(input.id));
  }

  @Implement(contract.receiptItems.replace)
  replace() {
    return implement(contract.receiptItems.replace).handler(({ input }) =>
      this.items.replace(input.id, input.items),
    );
  }
}
