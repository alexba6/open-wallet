-- ═══════════════════════════════════════════════════════════════════════════
--  Ledger invariants.
--
--  What Prisma cannot express, and yet what sets an accounting application
--  apart from a spreadsheet: the rules live IN the database, not in the
--  application code calling it. An import script, a psql console or a future
--  bug cannot bypass them.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. Composite keys, targets of the isolation FKs ───────────────────────
CREATE UNIQUE INDEX "accounts_id_tenantId_key" ON "accounts"("id", "tenantId");
CREATE UNIQUE INDEX "transactions_id_tenantId_key" ON "transactions"("id", "tenantId");

-- ── 2. An entry can never cross the boundary of a household ───────────────
-- The simple FK only guarantees that the account exists; the composite one
-- also guarantees that it belongs to the same household as the entry.
-- Isolation then stops resting on the discipline of the application code alone
-- — a clumsy import or a psql console hits the same barrier.
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_accountId_fkey";
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_transactionId_fkey";

ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transactionId_tenantId_fkey" FOREIGN KEY ("transactionId", "tenantId") REFERENCES "transactions"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_accountId_tenantId_fkey" FOREIGN KEY ("accountId", "tenantId") REFERENCES "accounts"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── 3. Denormalized columns, derived and not typed ────────────────────────
-- `tenantId` and `bookedAt` are copied from the transaction to allow
-- aggregates without a join. Recomputing them on every write, rather than
-- trusting the caller, makes them impossible to forge.
CREATE OR REPLACE FUNCTION ledger_sync_denorm() RETURNS trigger AS $$
BEGIN
  SELECT t."tenantId", t."bookedAt"
    INTO NEW."tenantId", NEW."bookedAt"
    FROM "transactions" t
   WHERE t.id = NEW."transactionId";

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Entry %: transaction % does not exist', NEW.id, NEW."transactionId";
  END IF;

  RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_sync_denorm_trg
  BEFORE INSERT OR UPDATE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION ledger_sync_denorm();

-- Corollary: moving a transaction in time must move its entries. Without this
-- propagation, historical balances would silently lie after the slightest date
-- correction.
CREATE OR REPLACE FUNCTION ledger_propagate_booked_at() RETURNS trigger AS $$
BEGIN
  UPDATE "ledger_entries"
     SET "bookedAt" = NEW."bookedAt"
   WHERE "transactionId" = NEW.id
     AND "bookedAt" IS DISTINCT FROM NEW."bookedAt";

  RETURN NULL;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_propagate_booked_at_trg
  AFTER UPDATE OF "bookedAt" ON "transactions"
  FOR EACH ROW EXECUTE FUNCTION ledger_propagate_booked_at();

-- ── 4. The central invariant: Σ(entries) = 0 ──────────────────────────────
-- Deferred to the end of the SQL transaction, otherwise inserting the first
-- entry of a pair would be impossible. It is the only formulation that allows
-- normal writes while forbidding an inconsistent state at commit.
CREATE OR REPLACE FUNCTION ledger_assert_balanced() RETURNS trigger AS $$
DECLARE
  txn        uuid := COALESCE(NEW."transactionId", OLD."transactionId");
  total      bigint;
  cnt        integer;
  currencies integer;
BEGIN
  SELECT COALESCE(SUM("amountCents"), 0), COUNT(*), COUNT(DISTINCT "currency")
    INTO total, cnt, currencies
    FROM "ledger_entries"
   WHERE "transactionId" = txn;

  -- Deleted transaction: its entries were deleted by cascade, nothing to
  -- check.
  IF cnt = 0 THEN
    RETURN NULL;
  END IF;

  IF cnt < 2 THEN
    RAISE EXCEPTION 'Transaction %: at least two entries are required (found %)', txn, cnt
      USING ERRCODE = 'check_violation';
  END IF;

  IF currencies > 1 THEN
    RAISE EXCEPTION 'Transaction %: multi-currency entries are not supported', txn
      USING ERRCODE = 'check_violation';
  END IF;

  IF total <> 0 THEN
    RAISE EXCEPTION 'Transaction % is unbalanced: sum of entries = %', txn, total
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NULL;
END; $$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER ledger_balanced_check
  AFTER INSERT OR UPDATE OR DELETE ON "ledger_entries"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger_assert_balanced();
