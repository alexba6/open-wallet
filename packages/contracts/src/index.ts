import type { InferContractRouterInputs, InferContractRouterOutputs } from '@orpc/contract';
import { accountsContract } from './accounts';
import { analyticsContract } from './analytics';
import { auditContract } from './audit';
import { authContract } from './auth';
import { budgetsContract } from './budgets';
import { healthContract } from './health';
import { householdsContract } from './households';
import { merchantsContract } from './merchants';
import { oauthContract } from './oauth';
import { paymentMethodsContract } from './payment-methods';
import { productsContract, receiptItemsContract } from './products';
import { reconciliationsContract } from './reconciliations';
import { savedViewsContract } from './saved-views';
import { settingsContract } from './settings';
import { tagsContract } from './tags';
import { transactionsContract } from './transactions';

export * from './accounts';
export * from './analytics';
export * from './audit';
export * from './auth';
export * from './budgets';
export * from './health';
export * from './households';
export * from './merchants';
export * from './oauth';
export * from './payment-methods';
export * from './primitives';
export * from './products';
export * from './reconciliations';
export * from './saved-views';
export * from './settings';
export * from './tags';
export * from './transactions';

/**
 * Root contract — the only boundary between apps/api and apps/web.
 *
 * Each domain (accounts, transactions, ledger, budgets…) is added here and
 * simultaneously becomes: Nest's typed routes, Next's typed client, and the OpenAPI
 * spec. A route that is not in this file does not exist.
 */
export const contract = {
  accounts: accountsContract,
  analytics: analyticsContract,
  audit: auditContract,
  auth: authContract,
  budgets: budgetsContract,
  health: healthContract,
  households: householdsContract,
  merchants: merchantsContract,
  oauth: oauthContract,
  paymentMethods: paymentMethodsContract,
  products: productsContract,
  receiptItems: receiptItemsContract,
  reconciliations: reconciliationsContract,
  savedViews: savedViewsContract,
  settings: settingsContract,
  tags: tagsContract,
  transactions: transactionsContract,
};

export type Contract = typeof contract;
export type ContractInputs = InferContractRouterInputs<Contract>;
export type ContractOutputs = InferContractRouterOutputs<Contract>;
