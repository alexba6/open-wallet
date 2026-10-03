'use client';

import type { SessionUser } from '@open-wallet/contracts';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@open-wallet/ui/components/dropdown-menu';
import { SidebarMenuButton } from '@open-wallet/ui/components/sidebar';
import { cn } from '@open-wallet/ui/lib/utils';
import { Check, ChevronsUpDown, Plus, Wallet } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { CreateHouseholdDialog } from './create-household-dialog';
import { activeRole, errorMessage, ROLE_LABEL, useSwitchHousehold } from './queries';

/**
 * The active household, and a way to change it.
 *
 * At the top of the sidebar rather than in the settings: it is information one wants to
 * see at all times — knowing which household an expense is recorded in matters as much
 * as recording it. The role shows underneath for the same reason: "read-only" explains
 * in advance the buttons that will refuse.
 */
export function HouseholdSwitcher({
  user,
  onNavigate,
}: {
  user: SessionUser;
  /** Closes the mobile drawer, which would otherwise stay open over the page. */
  onNavigate?: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const switchTo = useSwitchHousehold();

  const active = user.tenants.find((tenant) => tenant.id === user.activeTenantId);
  const role = activeRole(user);

  const select = async (tenantId: string, name: string) => {
    onNavigate?.();

    if (tenantId === user.activeTenantId) {
      return;
    }

    try {
      await switchTo.mutateAsync(tenantId);
      toast.success(`You are now in “${name}”`);
    } catch (cause) {
      toast.error(errorMessage(cause, 'Could not switch'));
    }
  };

  return (
    <>
      <DropdownMenu>
        {/* No `tooltip` here: it would make this button the target of a second trigger,
            and two components would fight over the same element. The menu shows the
            names in full anyway. */}
        <DropdownMenuTrigger render={<SidebarMenuButton size="lg" aria-label="Switch household" />}>
          <Wallet />
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-semibold">{active?.name ?? 'Household'}</span>
            <span className="truncate text-muted-foreground text-xs">{ROLE_LABEL[role]}</span>
          </span>
          <ChevronsUpDown className="ml-auto size-4 shrink-0 opacity-60" />
        </DropdownMenuTrigger>

        <DropdownMenuContent align="start" className="w-64">
          {/* The label lives *inside* the group: it is a `Menu.GroupLabel`, which
              requires its context and otherwise throws when the menu opens. */}
          <DropdownMenuGroup>
            <DropdownMenuLabel>Households</DropdownMenuLabel>
            {user.tenants.map((tenant) => (
              <DropdownMenuItem
                key={tenant.id}
                disabled={switchTo.isPending}
                onClick={() => void select(tenant.id, tenant.name)}
              >
                <Check
                  className={cn(tenant.id === user.activeTenantId ? 'opacity-100' : 'opacity-0')}
                />
                <span className="truncate">{tenant.name}</span>
                <span className="ml-auto shrink-0 text-muted-foreground text-xs">
                  {ROLE_LABEL[tenant.role]}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>

          <DropdownMenuSeparator />

          <DropdownMenuItem
            onClick={() => {
              onNavigate?.();
              setCreating(true);
            }}
          >
            <Plus />
            Create a household…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <CreateHouseholdDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
