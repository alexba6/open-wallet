-- ═══════════════════════════════════════════════════════════════════════════
--  Other names of products: scoped by household, and matchable.
--
--  1. `tenantId`. The Prisma extension only scopes tables that carry a
--     `tenantId` (tenant-scope.ts): without it, looking up an alias by label
--     from one household could return that of another — and attach the
--     recorded item to a foreign product.
--  2. `normalizedLabel`, unique per household: it is the matching key, as on
--     `products`, and one label cannot designate two products.
--  3. Composite FK (productId, tenantId), as on ledger_entries and
--     receipt_items: an alias cannot designate the product of another
--     household, whatever the code does.
--  4. RLS, as on every table carrying a `tenantId`.
--
--  NOT NULL columns without a default value: no code wrote to this table
--  before this migration. If it contained a row, the migration would fail —
--  that is intended, the household of an alias cannot be guessed.
-- ═══════════════════════════════════════════════════════════════════════════

-- DropForeignKey
ALTER TABLE "product_aliases" DROP CONSTRAINT "product_aliases_productId_fkey";

-- AlterTable
ALTER TABLE "product_aliases" ADD COLUMN     "normalizedLabel" TEXT NOT NULL,
ADD COLUMN     "tenantId" UUID NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "product_aliases_tenantId_normalizedLabel_key" ON "product_aliases"("tenantId", "normalizedLabel");

-- CreateIndex
CREATE UNIQUE INDEX "products_id_tenantId_key" ON "products"("id", "tenantId");

-- AddForeignKey
ALTER TABLE "product_aliases" ADD CONSTRAINT "product_aliases_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_aliases" ADD CONSTRAINT "product_aliases_productId_tenantId_fkey" FOREIGN KEY ("productId", "tenantId") REFERENCES "products"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row Level Security — same policy as the tables of
-- 20260821094111_row_level_security.
ALTER TABLE "product_aliases" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "product_aliases_tenant_isolation" ON "product_aliases"
  USING ("tenantId" = app_current_tenant())
  WITH CHECK ("tenantId" = app_current_tenant());
