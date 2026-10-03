-- The interface is in English: new accounts default to an English locale.
ALTER TABLE "users" ALTER COLUMN "locale" SET DEFAULT 'en-GB';
