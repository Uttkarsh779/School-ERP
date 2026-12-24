-- Additive only, safe to run more than once.
-- Which student details each class teacher may edit (the office ticks them when allowing).
-- The list is kept when editing is stopped, so the teacher's page can say the office stopped it.
ALTER TABLE "teachers" ADD COLUMN IF NOT EXISTS "studentEditFields" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
