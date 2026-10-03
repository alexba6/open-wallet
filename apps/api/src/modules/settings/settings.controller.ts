import { Controller } from '@nestjs/common';
import { contract } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { RequireRole } from '../../shared/auth/roles.js';
import { SettingsService } from './settings.service.js';

/**
 * No prefix: `@Implement` already carries the path declared in the contract.
 *
 * The required role is annotated here, not inferred from the HTTP method: administering
 * the household is not the same as recording an expense in it. As for the list of
 * members, only an owner can change it.
 */
@Controller()
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Implement(contract.settings.tenant)
  tenant() {
    return implement(contract.settings.tenant).handler(() => this.settings.tenant());
  }

  @RequireRole('ADMIN')
  @Implement(contract.settings.updateTenant)
  updateTenant() {
    return implement(contract.settings.updateTenant).handler(({ input }) =>
      this.settings.updateTenant(input),
    );
  }

  @Implement(contract.settings.members)
  members() {
    return implement(contract.settings.members).handler(() => this.settings.members());
  }

  @RequireRole('OWNER')
  @Implement(contract.settings.addMember)
  addMember() {
    return implement(contract.settings.addMember).handler(({ input }) =>
      this.settings.addMember(input),
    );
  }

  @RequireRole('OWNER')
  @Implement(contract.settings.updateMemberRole)
  updateMemberRole() {
    return implement(contract.settings.updateMemberRole).handler(({ input }) =>
      this.settings.updateMemberRole(input.id, input.role),
    );
  }

  @RequireRole('OWNER')
  @Implement(contract.settings.removeMember)
  removeMember() {
    return implement(contract.settings.removeMember).handler(({ input }) =>
      this.settings.removeMember(input.id),
    );
  }
}
