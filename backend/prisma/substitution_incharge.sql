-- Teachers the Super Admin ticks as "Substitution in-charge" may arrange daily cover.
ALTER TABLE "teachers" ADD COLUMN IF NOT EXISTS "isSubstitutionInCharge" BOOLEAN NOT NULL DEFAULT false;
