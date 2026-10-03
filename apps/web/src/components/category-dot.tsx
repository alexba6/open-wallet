import { cn } from '@open-wallet/ui/lib/utils';
import { categoryColorOrMuted } from '@/lib/category-color';

/**
 * Coloured dot placed before a category name.
 *
 * A dot rather than coloured text: the name keeps the theme's contrast — a category is
 * neither a success nor an error — and the colour only links the label to the ribbon of
 * the flow diagram or the bar of the chart. Purely decorative, hence hidden from screen
 * readers: the name is right next to it.
 */
export function CategoryDot({
  color,
  className,
}: {
  color: string | null | undefined;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn('size-2 shrink-0 rounded-full', className)}
      style={{ backgroundColor: categoryColorOrMuted(color) }}
    />
  );
}
