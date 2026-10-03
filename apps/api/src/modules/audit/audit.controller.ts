import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { AuditService } from './audit.service.js';

/** No prefix: `@Implement` already carries the path declared in the contract. */
@Controller()
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Implement(contract.audit.list)
  list() {
    return implement(contract.audit.list).handler(({ input }) => this.audit.list(input));
  }
}
