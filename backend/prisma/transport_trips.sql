-- Vehicle trips and village pick-ups for the daily transport report. Additive and safe to re-run.
ALTER TABLE "Vehicle" ADD COLUMN IF NOT EXISTS "vehicleType" TEXT;
ALTER TABLE "Vehicle" ADD COLUMN IF NOT EXISTS "model" TEXT;
ALTER TABLE "Vehicle" ADD COLUMN IF NOT EXISTS "notes" TEXT;
ALTER TABLE "Vehicle" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "TransportRoute" ADD COLUMN IF NOT EXISTS "vehicleId" INTEGER;
ALTER TABLE "TransportRoute" ADD COLUMN IF NOT EXISTS "tripNo" INTEGER;
ALTER TABLE "TransportRoute" ADD COLUMN IF NOT EXISTS "startTime" TEXT;
ALTER TABLE "TransportRoute" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TransportRoute_vehicleId_fkey') THEN
    ALTER TABLE "TransportRoute" ADD CONSTRAINT "TransportRoute_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "TransportVillage" ADD COLUMN IF NOT EXISTS "routeId" INTEGER;
ALTER TABLE "TransportVillage" ADD COLUMN IF NOT EXISTS "stopOrder" INTEGER;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TransportVillage_routeId_fkey') THEN
    ALTER TABLE "TransportVillage" ADD CONSTRAINT "TransportVillage_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "TransportRoute"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "TransportVillage_routeId_idx" ON "TransportVillage"("routeId");
