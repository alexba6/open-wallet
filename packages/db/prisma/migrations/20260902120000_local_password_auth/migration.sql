-- ═══════════════════════════════════════════════════════════════════════════
--  Local authentication (email + password), alongside OIDC.
--
--  The account becomes the meeting point of two methods rather than the
--  projection of a single one: `oidcSub` stops being mandatory,
--  `passwordHash` appears, and both can live on the same row — which is what
--  lets a user created through SSO give themselves a password later, and the
--  other way round.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE "users" ALTER COLUMN "oidcSub" DROP NOT NULL;

ALTER TABLE "users"
  ADD COLUMN "passwordHash"      TEXT,
  ADD COLUMN "passwordUpdatedAt" TIMESTAMP(3);

-- Without this constraint, an unfortunate UPDATE (SSO removed, digest erased)
-- would produce an account nobody can open anymore, and the error would only
-- show at the next sign-in attempt.
ALTER TABLE "users"
  ADD CONSTRAINT "users_has_credential"
  CHECK ("oidcSub" IS NOT NULL OR "passwordHash" IS NOT NULL);

-- The address is the local sign-in identifier. The application normalizes it
-- to lowercase on write; this index makes the rule verifiable in the database
-- and forbids "Jane@x.com" next to "jane@x.com".
UPDATE "users" SET "email" = lower("email") WHERE "email" <> lower("email");
CREATE UNIQUE INDEX "users_email_lower_key" ON "users" (lower("email"));
