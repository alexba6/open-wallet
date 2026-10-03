'use client';

import type { SessionUser } from '@open-wallet/contracts';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  useSidebar,
} from '@open-wallet/ui/components/sidebar';
import {
  ArrowLeftRight,
  FolderTree,
  LayoutDashboard,
  LineChart,
  LogOut,
  PiggyBank,
  Search,
  Settings,
  ShoppingBasket,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { HouseholdSwitcher } from '@/features/households/household-switcher';
import { GlobalSearch } from '@/features/search/global-search';
import { logout } from '../auth/use-session';

const NAV = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
  { href: '/accounts', label: 'Accounts', icon: Wallet },
  { href: '/categories', label: 'Categories', icon: FolderTree },
  { href: '/products', label: 'Products', icon: ShoppingBasket },
  { href: '/budgets', label: 'Budgets', icon: PiggyBank },
  { href: '/analysis', label: 'Analysis', icon: LineChart },
] as const;

/**
 * The sidebar, and on mobile the drawer that replaces it.
 *
 * A separate component because it needs the context opened by {@link AppShell}'s
 * `SidebarProvider`: that is where {@link closeDrawer} comes from.
 */
function AppSidebar({ user }: { user: SessionUser }) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  const inSettings = pathname.startsWith('/settings');

  /**
   * On mobile, the drawer lies over the page and nothing closes it: one navigated
   * behind a panel left open, which had to be dismissed by hand. Any entry therefore
   * closes it, including that of the page we are already on — it is also a way of
   * saying "I am done here". On a large screen, `setOpenMobile` drives nothing: the bar
   * stays in place.
   */
  const closeDrawer = () => setOpenMobile(false);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <HouseholdSwitcher user={user} onNavigate={closeDrawer} />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                {/* The global search opens through an event rather than a fake keyboard
                    shortcut: more honest about what this button really does. */}
                <SidebarMenuButton
                  tooltip="Search"
                  onClick={() => {
                    closeDrawer();
                    window.dispatchEvent(new Event('open-search'));
                  }}
                >
                  <Search />
                  <span>Search…</span>
                  <kbd className="ml-auto font-mono text-[10px] text-muted-foreground group-data-[collapsible=icon]:hidden">
                    ⌘K
                  </kbd>
                </SidebarMenuButton>
              </SidebarMenuItem>

              {NAV.map((item) => {
                const active =
                  item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                const Icon = item.icon;

                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      isActive={active}
                      tooltip={item.label}
                      render={<Link href={item.href} />}
                      aria-current={active ? 'page' : undefined}
                      onClick={closeDrawer}
                    >
                      <Icon />
                      <span>{item.label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              isActive={inSettings}
              tooltip="Settings"
              render={<Link href="/settings" />}
              aria-current={inSettings ? 'page' : undefined}
              onClick={closeDrawer}
            >
              <Settings />
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{user.displayName ?? user.email}</span>
                <span className="truncate text-muted-foreground text-xs">{user.email}</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton tooltip="Sign out" onClick={logout}>
              <LogOut />
              <span>Sign out</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}

export function AppShell({ user, children }: { user: SessionUser; children: React.ReactNode }) {
  return (
    // The default `min-h-svh` would make the wrapper grow with the content, and the
    // whole page would scroll — sidebar included. It is therefore bounded to the height
    // of `body`, each screen keeping its own internal scrolling under its `PageHeader`.
    <SidebarProvider className="h-full min-h-0 flex-1 overflow-hidden">
      <AppSidebar user={user} />

      {/* Below `sm`, this wrapper is what scrolls: header and filter bars leave with the
          content, height being too scarce on a phone to keep them pinned. From `sm` up
          it clips, and each screen takes back its internal scrolling under its
          `PageHeader` — which is what keeps the sidebar still. See `PageBody`. */}
      <SidebarInset className="min-h-0 min-w-0 overflow-auto sm:overflow-hidden">
        {children}
      </SidebarInset>

      <GlobalSearch />
    </SidebarProvider>
  );
}
