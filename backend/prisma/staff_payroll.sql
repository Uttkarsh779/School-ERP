-- Staff attendance, payroll and daily substitution (2026-11-27).
--   StaffAttendance   one row per staff member per day, entered by the office from the paper
--                     register (source OFFICE; a biometric import can use source DEVICE later)
--   StaffLeaveType    CL, LWP … with yearly quota, paid/unpaid, most days at a time
--   PayrollSetting    one row (id 1): the Super Admin's rules (late → leave, per-day basis …)
--   SalaryComponent   earnings / deductions (Basic, allowances, PF, ESI …)
--   StaffSalary       each person's monthly amounts, with history (effectiveFrom)
--   SalaryHoldRule    "hold the salary for these dates and pay it in month X" (summer vacation)
--   PayrollRun        one per month; DRAFT → FINALIZED (locks that month's attendance)
--   Payslip           one per person per run, with a snapshot of every line
--   SalaryHold        an amount held on a finalized payslip, released in a later month
--   Substitution      who covers an absent teacher's period on a date (record only)
-- Additive and safe to re-run.
BEGIN;

CREATE TABLE IF NOT EXISTS "StaffLeaveType" (
    "id" SERIAL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "daysPerYear" DECIMAL(5,1),
    "isPaid" BOOLEAN NOT NULL DEFAULT true,
    "maxAtOnce" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "StaffLeaveType_code_key" ON "StaffLeaveType"("code");

INSERT INTO "StaffLeaveType" ("code", "name", "daysPerYear", "isPaid", "maxAtOnce", "order")
VALUES ('CL', 'Casual leave', 12, true, 3, 1), ('LWP', 'Leave without pay', NULL, false, NULL, 2)
ON CONFLICT ("code") DO NOTHING;

ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "leaveTypeId" INTEGER;
DO $$ BEGIN
  ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "StaffLeaveType"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "StaffAttendance" (
    "id" SERIAL PRIMARY KEY,
    "staffId" INTEGER NOT NULL REFERENCES "teachers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "date" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "leaveTypeId" INTEGER REFERENCES "StaffLeaveType"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "leaveRequestId" INTEGER REFERENCES "LeaveRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "inTime" TEXT,
    "outTime" TEXT,
    "lateFine" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "source" TEXT NOT NULL DEFAULT 'OFFICE',
    "markedByUserId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "StaffAttendance_staffId_date_key" ON "StaffAttendance"("staffId", "date");
CREATE INDEX IF NOT EXISTS "StaffAttendance_date_idx" ON "StaffAttendance"("date");

CREATE TABLE IF NOT EXISTS "PayrollSetting" (
    "id" INTEGER PRIMARY KEY DEFAULT 1,
    "staffSundayOff" BOOLEAN NOT NULL DEFAULT true,
    "staffOffSaturdays" INTEGER[] NOT NULL DEFAULT ARRAY[2]::INTEGER[],
    "payDayBasis" TEXT NOT NULL DEFAULT 'MONTH_DAYS',
    "latesPerDay" INTEGER NOT NULL DEFAULT 3,
    "lateLeaveTypeId" INTEGER REFERENCES "StaffLeaveType"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "lateFineAmount" DECIMAL(10,2) NOT NULL DEFAULT 100,
    "reportingTime" TEXT NOT NULL DEFAULT '07:30',
    "leavingTime" TEXT NOT NULL DEFAULT '14:30',
    "workHoursPerDay" DECIMAL(4,1) NOT NULL DEFAULT 8,
    "payFromDay" INTEGER NOT NULL DEFAULT 10,
    "payToDay" INTEGER NOT NULL DEFAULT 20,
    "unmarkedAs" TEXT NOT NULL DEFAULT 'PRESENT',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "PayrollSetting" ("id", "lateLeaveTypeId")
SELECT 1, (SELECT "id" FROM "StaffLeaveType" WHERE "code" = 'CL')
ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "SalaryComponent" (
    "id" SERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "calc" TEXT NOT NULL DEFAULT 'FIXED',
    "percent" DECIMAL(6,3),
    "percentOf" TEXT,
    "maxAmount" DECIMAL(10,2),
    "prorate" BOOLEAN NOT NULL DEFAULT true,
    "isBasic" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "SalaryComponent" ("name", "kind", "calc", "percent", "percentOf", "maxAmount", "prorate", "isBasic", "isActive", "order")
SELECT * FROM (VALUES
  ('Basic salary', 'EARNING', 'FIXED', NULL::DECIMAL, NULL, NULL::DECIMAL, true, true, true, 1),
  ('Allowance', 'EARNING', 'FIXED', NULL::DECIMAL, NULL, NULL::DECIMAL, true, false, true, 2),
  ('Provident Fund (PF)', 'DEDUCTION', 'PERCENT', 12::DECIMAL, 'BASIC', 1800::DECIMAL, false, false, false, 10),
  ('ESI', 'DEDUCTION', 'PERCENT', 0.75::DECIMAL, 'GROSS', NULL::DECIMAL, false, false, false, 11)
) AS v(name, kind, calc, percent, "percentOf", "maxAmount", prorate, "isBasic", "isActive", "order")
WHERE NOT EXISTS (SELECT 1 FROM "SalaryComponent");

CREATE TABLE IF NOT EXISTS "StaffSalary" (
    "id" SERIAL PRIMARY KEY,
    "staffId" INTEGER NOT NULL REFERENCES "teachers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "effectiveFrom" DATE NOT NULL,
    "amounts" JSONB NOT NULL DEFAULT '{}',
    "note" TEXT,
    "createdByUserId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "StaffSalary_staffId_effectiveFrom_key" ON "StaffSalary"("staffId", "effectiveFrom");

CREATE TABLE IF NOT EXISTS "SalaryHoldRule" (
    "id" SERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "fromDate" DATE NOT NULL,
    "toDate" DATE NOT NULL,
    "releaseMonth" TEXT NOT NULL,
    "staffCategories" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "PayrollRun" (
    "id" SERIAL PRIMARY KEY,
    "month" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "note" TEXT,
    "createdByUserId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "finalizedAt" TIMESTAMP(3),
    "finalizedByUserId" INTEGER REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "PayrollRun_month_key" ON "PayrollRun"("month");

CREATE TABLE IF NOT EXISTS "Payslip" (
    "id" SERIAL PRIMARY KEY,
    "runId" INTEGER NOT NULL REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "staffId" INTEGER NOT NULL REFERENCES "teachers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "data" JSONB NOT NULL DEFAULT '{}',
    "gross" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalDeductions" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "net" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "adjustments" JSONB NOT NULL DEFAULT '[]',
    "withheld" BOOLEAN NOT NULL DEFAULT false,
    "withheldReason" TEXT,
    "paidOn" DATE,
    "paymentMode" TEXT,
    "paymentRef" TEXT,
    "paidByUserId" INTEGER REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "Payslip_runId_staffId_key" ON "Payslip"("runId", "staffId");
CREATE INDEX IF NOT EXISTS "Payslip_staffId_idx" ON "Payslip"("staffId");
CREATE INDEX IF NOT EXISTS "Payslip_paidOn_idx" ON "Payslip"("paidOn");

CREATE TABLE IF NOT EXISTS "SalaryHold" (
    "id" SERIAL PRIMARY KEY,
    "payslipId" INTEGER NOT NULL REFERENCES "Payslip"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "staffId" INTEGER NOT NULL REFERENCES "teachers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "ruleId" INTEGER REFERENCES "SalaryHoldRule"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "label" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "fromMonth" TEXT NOT NULL,
    "releaseMonth" TEXT NOT NULL,
    "releasedPayslipId" INTEGER REFERENCES "Payslip"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "SalaryHold_staffId_releaseMonth_idx" ON "SalaryHold"("staffId", "releaseMonth");

CREATE TABLE IF NOT EXISTS "Substitution" (
    "id" SERIAL PRIMARY KEY,
    "date" DATE NOT NULL,
    "timetableSlotId" INTEGER NOT NULL REFERENCES "TimetableSlot"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "absentStaffId" INTEGER NOT NULL REFERENCES "teachers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "substituteStaffId" INTEGER NOT NULL REFERENCES "teachers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "note" TEXT,
    "createdByUserId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "Substitution_date_timetableSlotId_key" ON "Substitution"("date", "timetableSlotId");
CREATE INDEX IF NOT EXISTS "Substitution_substituteStaffId_date_idx" ON "Substitution"("substituteStaffId", "date");

COMMIT;
