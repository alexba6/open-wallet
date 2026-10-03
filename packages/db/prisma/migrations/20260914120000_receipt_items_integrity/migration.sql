-- ═══════════════════════════════════════════════════════════════════════════
--  Expense items: the guarantees that do not depend on the code.
--
--  1. Composite FK (transactionId, tenantId), as on ledger_entries: an item
--     cannot target the transaction of another household, even when inserted
--     from psql or a future import script.
--  2. Positivity CHECK. The domain already computes and validates these
--     values; the database refuses whatever bypassed the domain. Prisma does
--     not model CHECKs: `migrate diff` therefore does not see them, and
--     reports no drift.
-- ═══════════════════════════════════════════════════════════════════════════

-- DropForeignKey
ALTER TABLE "receipt_items" DROP CONSTRAINT "receipt_items_transactionId_fkey";

-- AddForeignKey
ALTER TABLE "receipt_items" ADD CONSTRAINT "receipt_items_transactionId_tenantId_fkey" FOREIGN KEY ("transactionId", "tenantId") REFERENCES "transactions"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "receipt_items"
  ADD CONSTRAINT "receipt_items_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "receipt_items_amounts_non_negative"
    CHECK ("unitPriceCents" >= 0 AND "discountCents" >= 0 AND "totalCents" >= 0);

ALTER TABLE "products"
  ADD CONSTRAINT "products_reference_quantity_positive"
    CHECK ("referenceQuantity" IS NULL OR "referenceQuantity" > 0);
