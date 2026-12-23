-- Additive only, safe to run more than once.
-- School houses, the class-teacher / student edit permissions, student change requests,
-- and a log of every change to a student's details.

CREATE TABLE IF NOT EXISTS "House" (
  "id" SERIAL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "color" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "House_name_key" ON "House"("name");

ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "houseId" INTEGER;
ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "canEditProfile" BOOLEAN NOT NULL DEFAULT false;
DO $$ BEGIN
  ALTER TABLE "Student" ADD CONSTRAINT "Student_houseId_fkey" FOREIGN KEY ("houseId") REFERENCES "House"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "teachers" ADD COLUMN IF NOT EXISTS "canEditStudents" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "StudentProfileRequest" (
  "id" SERIAL PRIMARY KEY,
  "studentId" INTEGER NOT NULL REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "changes" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "requestedByUserId" INTEGER NOT NULL,
  "reviewedByUserId" INTEGER,
  "reviewNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedAt" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS "StudentProfileRequest_studentId_status_idx" ON "StudentProfileRequest"("studentId", "status");

CREATE TABLE IF NOT EXISTS "StudentEditLog" (
  "id" SERIAL PRIMARY KEY,
  "studentId" INTEGER NOT NULL REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" INTEGER NOT NULL,
  "role" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "changes" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "StudentEditLog_studentId_createdAt_idx" ON "StudentEditLog"("studentId", "createdAt");

-- The four starting houses (renamed or changed later in Settings). Only when there are none yet.
INSERT INTO "House" ("name", "color", "sortOrder")
SELECT v.name, v.color, v.ord FROM (VALUES ('Red', '#c62828', 1), ('Blue', '#1565c0', 2), ('Green', '#2e7d32', 3), ('Yellow', '#f9a825', 4)) AS v(name, color, ord)
WHERE NOT EXISTS (SELECT 1 FROM "House");
