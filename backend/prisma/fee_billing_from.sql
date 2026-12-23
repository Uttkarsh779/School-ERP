-- Additive only: the month fees start being billed in this system ("YYYY-MM", e.g. "2027-01").
-- Months before it were handled in the school's old software; what was still owed then is
-- carried in as one "Previous dues" charge, so those months are never billed again here.
-- Safe to run more than once.
ALTER TABLE "FeeBillingSetting" ADD COLUMN IF NOT EXISTS "billingFrom" TEXT;
