import { cn } from '@open-wallet/ui/lib/utils';

/**
 * The body of a screen, under its {@link PageHeader}.
 *
 * Below `sm`, the whole page scrolls — header and filter bars included. Pinning them
 * cost a hundred and fifty pixels out of a phone's seven hundred, permanently, for
 * banners consulted only once. From `sm` up height stops being scarce: the body takes
 * back its internal scrolling, the banners stay in place and the sidebar does not move
 * — the counterpart of `SidebarInset`'s `overflow`.
 */
export function PageBody({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn('p-4 sm:min-h-0 sm:flex-1 sm:overflow-auto sm:p-6', className)}>
      {children}
    </div>
  );
}
