import type { AccountNode, CategoryTotal } from '@open-wallet/contracts';

export type CategorySort = 'amount' | 'name';

/** Ignoring accents and case: "Café" is found by typing "cafe". */
function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/**
 * The tree reduced to the branches that contain a match.
 *
 * A parent is kept as soon as one of its descendants matches — otherwise the search
 * would hide the path to the result. Conversely, a node that matches itself keeps all
 * its descendants: we have just reached it, now is the time to go down into it.
 */
export function filterCategories(nodes: AccountNode[], search: string): AccountNode[] {
  const needle = fold(search.trim());
  if (!needle) {
    return nodes;
  }

  const walk = (node: AccountNode): AccountNode | null => {
    if (fold(node.name).includes(needle)) {
      return node;
    }
    const children = node.children
      .map(walk)
      .filter((child): child is AccountNode => child !== null);
    return children.length > 0 ? { ...node, children } : null;
  };

  return nodes.map(walk).filter((node): node is AccountNode => node !== null);
}

/**
 * The sorted tree, at every level.
 *
 * By amount first: the question this screen is asked is "where does the money go", and
 * the contract's `position` field is never filled in for now — an alphabetical default
 * would only mimic an order nobody chose.
 */
export function sortCategories(
  nodes: AccountNode[],
  sort: CategorySort,
  totals: Map<string, CategoryTotal> | undefined,
): AccountNode[] {
  const weight = (node: AccountNode) => Math.abs(totals?.get(node.id)?.subtreeCents ?? 0);

  const compare = (a: AccountNode, b: AccountNode) =>
    sort === 'name'
      ? a.name.localeCompare(b.name, 'en')
      : weight(b) - weight(a) || a.name.localeCompare(b.name, 'en');

  return nodes
    .map((node) => ({ ...node, children: sortCategories(node.children, sort, totals) }))
    .sort(compare);
}

/** The identifiers of the nodes that have children — those "expand all" opens. */
export function collectBranchIds(nodes: AccountNode[], into = new Set<string>()): Set<string> {
  for (const node of nodes) {
    if (node.children.length > 0) {
      into.add(node.id);
      collectBranchIds(node.children, into);
    }
  }
  return into;
}

/** Sum of the roots: the denominator of the bars and the total of a section. */
export function sumSection(
  nodes: AccountNode[],
  totals: Map<string, CategoryTotal> | undefined,
): number {
  return nodes.reduce((total, node) => total + (totals?.get(node.id)?.subtreeCents ?? 0), 0);
}

/** How many categories, descendants included. */
export function countCategories(nodes: AccountNode[]): number {
  return nodes.reduce((total, node) => total + 1 + countCategories(node.children), 0);
}
