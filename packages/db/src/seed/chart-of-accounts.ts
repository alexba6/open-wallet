import type { AccountKind } from '../generated/prisma/enums.js';

export interface CategoryNode {
  name: string;
  /** Slug segment, lowercase without accents. */
  key: string;
  /**
   * Hue of the category, taken from the contract's palette (`CategoryColor`).
   *
   * Carried by the roots only: {@link flattenTree} propagates it to all descendants. A
   * colour written on each row rather than inferred on read — that is what allows
   * recolouring a single subcategory without the tree overriding it on the next render.
   */
  color?: string;
  children?: readonly CategoryNode[];
}

export interface SystemAccountSpec {
  name: string;
  key: string;
  kind: AccountKind;
}

/**
 * Technical accounts, created for every household and impossible to delete.
 *
 * Without `equity.opening`, entering the opening balance of an account would mean
 * making up a fictitious income that would skew every income analysis.
 */
export const SYSTEM_ACCOUNTS: readonly SystemAccountSpec[] = [
  { name: 'Opening balance', key: 'opening', kind: 'EQUITY' },
  { name: 'Reconciliation difference', key: 'rounding', kind: 'EQUITY' },
];

/**
 * Expense tree of a typical household, on two levels.
 *
 * Deliberately provided rather than left to build: pruning what is not needed is much
 * faster than creating everything, and consistent categorization from the first entry
 * avoids recategorizing six months later.
 */
export const EXPENSE_TREE: readonly CategoryNode[] = [
  {
    name: 'Food',
    key: 'food',
    color: 'orange',
    children: [
      { name: 'Groceries', key: 'groceries' },
      { name: 'Bakery', key: 'bakery' },
      { name: 'Restaurants', key: 'restaurants' },
      { name: 'Coffee & snacks', key: 'coffee-snacks' },
    ],
  },
  {
    name: 'Housing',
    key: 'housing',
    color: 'blue',
    children: [
      { name: 'Rent or mortgage', key: 'rent-mortgage' },
      { name: 'Building fees', key: 'building-fees' },
      { name: 'Electricity & gas', key: 'energy' },
      { name: 'Water', key: 'water' },
      { name: 'Internet & phone', key: 'telecom' },
      { name: 'Home insurance', key: 'home-insurance' },
      { name: 'Repairs & maintenance', key: 'maintenance' },
      { name: 'Furniture', key: 'furniture' },
    ],
  },
  {
    name: 'Transport',
    key: 'transport',
    color: 'cyan',
    children: [
      { name: 'Fuel', key: 'fuel' },
      { name: 'Public transport', key: 'public-transport' },
      { name: 'Car insurance', key: 'car-insurance' },
      { name: 'Car maintenance', key: 'car-maintenance' },
      { name: 'Tolls & parking', key: 'tolls-parking' },
      { name: 'Taxi & ride-hailing', key: 'taxi' },
    ],
  },
  {
    name: 'Health',
    key: 'health',
    color: 'rose',
    children: [
      { name: 'Doctor', key: 'doctor' },
      { name: 'Pharmacy', key: 'pharmacy' },
      { name: 'Health insurance', key: 'health-insurance' },
      { name: 'Dental & optical', key: 'dental-optical' },
    ],
  },
  {
    name: 'Leisure',
    key: 'leisure',
    color: 'violet',
    children: [
      { name: 'Culture & outings', key: 'culture-outings' },
      { name: 'Sport', key: 'sport' },
      { name: 'Travel', key: 'travel' },
      { name: 'Books & games', key: 'books-games' },
    ],
  },
  {
    name: 'Subscriptions',
    key: 'subscriptions',
    color: 'fuchsia',
    children: [
      { name: 'Streaming', key: 'streaming' },
      { name: 'Software & services', key: 'software' },
      { name: 'Press', key: 'press' },
    ],
  },
  {
    name: 'Shopping',
    key: 'shopping',
    color: 'amber',
    children: [
      { name: 'Clothing', key: 'clothing' },
      { name: 'Electronics', key: 'electronics' },
      { name: 'Gifts', key: 'gifts' },
    ],
  },
  {
    name: 'Daily life',
    key: 'daily-life',
    color: 'sky',
    children: [
      { name: 'Personal care', key: 'personal-care' },
      { name: 'Pets', key: 'pets' },
      { name: 'Children', key: 'children' },
      { name: 'Bank fees', key: 'bank-fees' },
    ],
  },
  {
    name: 'Taxes',
    key: 'taxes',
    color: 'indigo',
    children: [
      { name: 'Income tax', key: 'income-tax' },
      { name: 'Property tax', key: 'property-tax' },
      { name: 'Council tax', key: 'council-tax' },
    ],
  },
  {
    name: 'Other',
    key: 'other',
    color: 'slate',
    children: [{ name: 'Uncategorized', key: 'uncategorized' }],
  },
];

export const INCOME_TREE: readonly CategoryNode[] = [
  {
    name: 'Employment income',
    key: 'employment',
    color: 'emerald',
    children: [
      { name: 'Salary', key: 'salary' },
      { name: 'Bonuses', key: 'bonuses' },
      { name: 'Self-employment', key: 'self-employment' },
    ],
  },
  {
    name: 'Refunds',
    key: 'refunds',
    color: 'lime',
    children: [
      { name: 'Health refunds', key: 'health' },
      { name: 'Other refunds', key: 'other' },
    ],
  },
  {
    name: 'Financial income',
    key: 'financial',
    color: 'teal',
    children: [
      { name: 'Interest', key: 'interest' },
      { name: 'Dividends', key: 'dividends' },
    ],
  },
  {
    name: 'Other income',
    key: 'other',
    color: 'yellow',
    children: [
      { name: 'Gifts received', key: 'gifts-received' },
      { name: 'Second-hand sales', key: 'second-hand-sales' },
    ],
  },
];

export interface FlatAccount {
  kind: AccountKind;
  name: string;
  slug: string;
  path: string;
  parentSlug: string | null;
  isSystem: boolean;
  position: number;
  color: string | null;
}

/**
 * Flattens a tree into rows ready to insert.
 *
 * `slug` is the stable key (`expense.food.groceries`) used by the seed and the
 * categorization rules; `path` is the materialized path (`expense/food/groceries`) that
 * makes "everything under Food" a single indexed LIKE, without a recursive query.
 */
export function flattenTree(
  kind: AccountKind,
  root: string,
  nodes: readonly CategoryNode[],
): FlatAccount[] {
  const rows: FlatAccount[] = [];

  const walk = (
    node: CategoryNode,
    parentSlug: string | null,
    parentPath: string,
    position: number,
    inherited: string | null,
  ): void => {
    const slug = parentSlug ? `${parentSlug}.${node.key}` : `${root}.${node.key}`;
    const path = `${parentPath}/${node.key}`;
    const color = node.color ?? inherited;

    rows.push({
      kind,
      name: node.name,
      slug,
      path,
      parentSlug,
      isSystem: false,
      position,
      color,
    });

    node.children?.forEach((child, index) => {
      walk(child, slug, path, index, color);
    });
  };

  nodes.forEach((node, index) => {
    walk(node, null, root, index, null);
  });
  return rows;
}

/** The whole default chart of accounts, in insertion order. */
export function defaultChartOfAccounts(): FlatAccount[] {
  const system = SYSTEM_ACCOUNTS.map((account, index) => ({
    kind: account.kind,
    name: account.name,
    slug: `equity.${account.key}`,
    path: `equity/${account.key}`,
    parentSlug: null,
    isSystem: true,
    position: index,
    color: null,
  }));

  return [
    ...system,
    ...flattenTree('EXPENSE', 'expense', EXPENSE_TREE),
    ...flattenTree('INCOME', 'income', INCOME_TREE),
  ];
}
