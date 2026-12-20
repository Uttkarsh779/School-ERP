-- Keep substitution history when a timetable period is deleted or changed: each cover row keeps
-- its own copy of the period, class and subject, and the link to the period is cleared instead
-- of deleting the row.
ALTER TABLE "Substitution" ADD COLUMN IF NOT EXISTS "periodNumber" INTEGER;
ALTER TABLE "Substitution" ADD COLUMN IF NOT EXISTS "classLabel" TEXT;
ALTER TABLE "Substitution" ADD COLUMN IF NOT EXISTS "subjectName" TEXT;

UPDATE "Substitution" s
SET "periodNumber" = t."periodNumber",
    "classLabel"   = c."className" || ' - ' || c."section",
    "subjectName"  = sub."name"
FROM "TimetableSlot" t
JOIN "ClassSection" c ON c.id = t."classSectionId"
LEFT JOIN "Subject" sub ON sub.id = t."subjectId"
WHERE s."timetableSlotId" = t.id AND s."periodNumber" IS NULL;

UPDATE "Substitution" SET "periodNumber" = 0 WHERE "periodNumber" IS NULL;
UPDATE "Substitution" SET "classLabel" = '' WHERE "classLabel" IS NULL;
ALTER TABLE "Substitution" ALTER COLUMN "periodNumber" SET NOT NULL;
ALTER TABLE "Substitution" ALTER COLUMN "classLabel" SET NOT NULL;

ALTER TABLE "Substitution" ALTER COLUMN "timetableSlotId" DROP NOT NULL;
ALTER TABLE "Substitution" DROP CONSTRAINT IF EXISTS "Substitution_timetableSlotId_fkey";
ALTER TABLE "Substitution" ADD CONSTRAINT "Substitution_timetableSlotId_fkey"
  FOREIGN KEY ("timetableSlotId") REFERENCES "TimetableSlot"(id) ON UPDATE CASCADE ON DELETE SET NULL;
