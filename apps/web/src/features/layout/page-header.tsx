import { Separator } from '@open-wallet/ui/components/separator';
import { SidebarTrigger } from '@open-wallet/ui/components/sidebar';

export function PageHeader({
  title,
  actions,
}: {
  title: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    // `sticky`: below `sm`, the wrapper scrolls (see `AppShell`), and the header alone
    // stays attached to the top — the title and the access to the drawer do not leave
    // with the list. Above `sm` it already does not scroll, the rule changes nothing.
    // An opaque background is mandatory: content passes underneath.
    <header className="sticky top-0 z-10 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 border-border border-b bg-background px-4 py-4 sm:px-6">
      {/* The only access to the sidebar once collapsed — and the only one at all on
          mobile, where it comes out as a drawer. */}
      <SidebarTrigger className="-ml-2" />
      <Separator orientation="vertical" className="h-5" />

      {/* The title's minimum width is what decides the line wrap: as long as the title
          keeps its ten rem, the actions stay level with it; as soon as they would take
          them, they go underneath — alone on their line, `ml-auto` keeps them on the
          right. A `w-full` below `sm` would have pushed them down even when they fit. */}
      <h1 className="min-w-40 flex-1 font-semibold text-xl tracking-tight">{title}</h1>
      {actions && (
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{actions}</div>
      )}
    </header>
  );
}
