import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { AnalyticsService } from './analytics.service.js';

/** No prefix: `@Implement` already carries the path declared in the contract. */
@Controller()
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Implement(contract.analytics.summary)
  summary() {
    return implement(contract.analytics.summary).handler(() => this.analytics.summary());
  }

  @Implement(contract.analytics.netWorth)
  netWorth() {
    return implement(contract.analytics.netWorth).handler(({ input }) =>
      this.analytics.netWorth(input),
    );
  }

  @Implement(contract.analytics.spendingByCategory)
  spendingByCategory() {
    return implement(contract.analytics.spendingByCategory).handler(({ input }) =>
      this.analytics.spendingByCategory(input),
    );
  }

  @Implement(contract.analytics.categoryTotals)
  categoryTotals() {
    return implement(contract.analytics.categoryTotals).handler(({ input }) =>
      this.analytics.categoryTotals(input),
    );
  }

  @Implement(contract.analytics.spendingMonthly)
  spendingMonthly() {
    return implement(contract.analytics.spendingMonthly).handler(({ input }) =>
      this.analytics.spendingMonthly(input.months),
    );
  }

  @Implement(contract.analytics.cashFlow)
  cashFlow() {
    return implement(contract.analytics.cashFlow).handler(({ input }) =>
      this.analytics.cashFlow(input),
    );
  }

  @Implement(contract.analytics.accountBalance)
  accountBalance() {
    return implement(contract.analytics.accountBalance).handler(({ input }) =>
      this.analytics.accountBalance(input),
    );
  }
}
