import { CATEGORY_COLORS } from '@open-wallet/contracts';

/**
 * Resolves the hue stored on a category into a theme variable.
 *
 * The database keeps a name (`orange`), not a value: `globals.css` decides what it is
 * worth in light and dark. The guard is not decorative — the contract outputs `color`
 * as a free `string` to tolerate rows written before the palette, and a non-existent
 * variable would render an empty `fill` rather than a visible error.
 */
const KNOWN = new Set<string>(CATEGORY_COLORS);

export function categoryColorVar(color: string | null | undefined): string | undefined {
  return color && KNOWN.has(color) ? `var(--category-${color})` : undefined;
}

/** The same hue, falling back to a neutral theme colour when it is missing. */
export function categoryColorOrMuted(color: string | null | undefined): string {
  return categoryColorVar(color) ?? 'var(--muted-foreground)';
}
