-- ═══════════════════════════════════════════════════════════════════════════
--  Household isolation, second layer: Row Level Security.
--
--  The first layer is the Prisma client extension, which refuses any query
--  outside a context. This one lives in the database: a connection that forgot
--  the scope sees no row, instead of exposing the household next door.
--
--  Actual reach, worth knowing: PostgreSQL exempts the OWNER of the tables
--  from their policies, unless FORCE ROW LEVEL SECURITY is set. Since the
--  application is the owner, this migration changes nothing for it — no extra
--  cost, no extra transaction. It does protect against any OTHER role:
--  operations psql console, import script, future reporting role.
--
--  To extend the protection to the application itself, it would have to run
--  under a non-owner role and set `SET LOCAL app.tenant_id` at the start of
--  each transaction. The policies below would then not need a single change.
-- ═══════════════════════════════════════════════════════════════════════════

-- The second argument `true` returns NULL rather than raising when the setting
-- is missing: a connection without a scope sees zero rows, which is exactly
-- the behaviour wanted — a visible failure, not a leak.
CREATE OR REPLACE FUNCTION app_current_tenant() RETURNS uuid AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

ALTER TABLE "account_balance_snapshots" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "account_balance_snapshots_tenant_isolation" ON "account_balance_snapshots"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "accounts_tenant_isolation" ON "accounts"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "alerts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "alerts_tenant_isolation" ON "alerts"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "attachments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "attachments_tenant_isolation" ON "attachments"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "audit_logs_tenant_isolation" ON "audit_logs"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "budgets" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "budgets_tenant_isolation" ON "budgets"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "extracted_documents" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "extracted_documents_tenant_isolation" ON "extracted_documents"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "ingestion_jobs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ingestion_jobs_tenant_isolation" ON "ingestion_jobs"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "ledger_entries" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ledger_entries_tenant_isolation" ON "ledger_entries"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "memberships" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "memberships_tenant_isolation" ON "memberships"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "merchants" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "merchants_tenant_isolation" ON "merchants"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "net_worth_snapshots" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "net_worth_snapshots_tenant_isolation" ON "net_worth_snapshots"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "payment_methods" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "payment_methods_tenant_isolation" ON "payment_methods"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "price_observations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "price_observations_tenant_isolation" ON "price_observations"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "products_tenant_isolation" ON "products"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "receipt_items" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "receipt_items_tenant_isolation" ON "receipt_items"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "reconciliations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "reconciliations_tenant_isolation" ON "reconciliations"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "recurring_rules" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "recurring_rules_tenant_isolation" ON "recurring_rules"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "saved_views" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "saved_views_tenant_isolation" ON "saved_views"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "tags" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tags_tenant_isolation" ON "tags"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

ALTER TABLE "transactions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "transactions_tenant_isolation" ON "transactions"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());

