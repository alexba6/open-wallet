import type { TransactionDetail } from '@open-wallet/contracts';
import type { AccountRef } from '@open-wallet/domain';

/**
 * Ports of the module — what the ledger needs, expressed without Prisma.
 *
 * The point is not ceremony: it keeps the balance rules testable without a database,
 * and the Prisma implementation replaceable.
 */
export interface AccountLookupPort {
  /** Resolves accounts of the current household. Absent = not found or archived. */
  findRefs(ids: readonly string[]): Promise<Map<string, AccountRef>>;
  findSystemAccount(slug: string): Promise<AccountRef | null>;
}

export const ACCOUNT_LOOKUP = Symbol('ACCOUNT_LOOKUP');

/**
 * The ledger persists and returns the shape declared in the contract.
 *
 * Inserting a separate output type here would only add a conversion to maintain on both
 * sides: the contract is already the shared expression of the model, not a transport
 * detail.
 */
export type PersistedTransaction = TransactionDetail;
export type PersistedEntry = TransactionDetail['entries'][number];
