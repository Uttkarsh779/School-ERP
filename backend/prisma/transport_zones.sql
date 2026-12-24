-- Additive only, safe to run more than once.
-- Transport zones: places with the same fee are one zone ("Zone 1 (₹200)"). Each zone gets a
-- hidden "Others (Zone N)" entry for students whose place isn't on the list; the
-- student's own place name is kept on their transport record (otherPlace).

CREATE TABLE IF NOT EXISTS "TransportZone" (
  "id" SERIAL PRIMARY KEY,
  "number" INTEGER NOT NULL,
  "monthlyFee" DECIMAL(10,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "TransportZone_number_key" ON "TransportZone"("number");

ALTER TABLE "TransportVillage" ADD COLUMN IF NOT EXISTS "zoneId" INTEGER;
ALTER TABLE "TransportVillage" ADD COLUMN IF NOT EXISTS "isOther" BOOLEAN NOT NULL DEFAULT false;
DO $$ BEGIN
  ALTER TABLE "TransportVillage" ADD CONSTRAINT "TransportVillage_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "TransportZone"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "StudentTransportAssignment" ADD COLUMN IF NOT EXISTS "otherPlace" TEXT;

-- First run only: one zone per fee in use today, numbered cheapest first.
DO $$
DECLARE r RECORD; n INTEGER := 0; zid INTEGER; vid INTEGER; eff TIMESTAMP(3);
BEGIN
  IF EXISTS (SELECT 1 FROM "TransportZone") THEN RETURN; END IF;
  FOR r IN SELECT DISTINCT "monthlyFee" AS fee FROM "TransportVillage" WHERE NOT "isOther" ORDER BY 1 LOOP
    n := n + 1;
    INSERT INTO "TransportZone"("number","monthlyFee") VALUES (n, r.fee) RETURNING id INTO zid;
    UPDATE "TransportVillage" SET "zoneId" = zid WHERE "monthlyFee" = r.fee AND NOT "isOther";
    -- Its "Other places" entry bills the same fee from the same date as the zone's villages.
    SELECT min(h."effectiveDate") INTO eff FROM "VillageFeeHistory" h JOIN "TransportVillage" v ON v.id = h."villageId" WHERE v."zoneId" = zid;
    INSERT INTO "TransportVillage"(name,"monthlyFee","isActive","zoneId","isOther","createdAt","updatedAt")
      VALUES ('Others (Zone ' || n || ')', r.fee, true, zid, true, now(), now()) RETURNING id INTO vid;
    INSERT INTO "VillageFeeHistory"("villageId","monthlyFee","effectiveDate","createdAt") VALUES (vid, r.fee, coalesce(eff, now()), now());
  END LOOP;
END $$;
