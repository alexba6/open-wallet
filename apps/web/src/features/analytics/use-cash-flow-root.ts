'use client';

import { parseAsString, useQueryState } from 'nuqs';

/**
 * The category the flow diagram is recentred on, carried by the URL.
 *
 * `history: 'push'` where {@link useDateRange} uses `replace`: going down into a
 * category is a navigation, not a setting. That is what makes the browser's back button
 * climb one level instead of leaving the screen — and an open view shareable as is.
 */
export function useCashFlowRoot() {
  const [rootId, setRootId] = useQueryState(
    'category',
    parseAsString.withOptions({ history: 'push', clearOnDefault: true }),
  );

  return {
    rootId: rootId ?? undefined,
    open: (id: string) => void setRootId(id),
    close: () => void setRootId(null),
  };
}
