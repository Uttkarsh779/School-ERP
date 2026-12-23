-- Late fine on/off switch per session, and the date after which the fine applies
-- (Fees -> Settings). Additive and safe to re-run.
ALTER TABLE "LateFeeRule" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "LateFeeRule" ADD COLUMN IF NOT EXISTS "fineAfterDay" INTEGER;
