import assert from "node:assert/strict";
import { computePayslip, staffOffDays, walkMonth, type AttRec, type Component, type LeaveTypeInfo, type Rules } from "../modules/payroll/calc";

// Payroll arithmetic with the school's contract rules (no database).
const CL: LeaveTypeInfo = { id: 1, code: "CL", name: "Casual leave", daysPerYear: 12, isPaid: true };
const LWP: LeaveTypeInfo = { id: 2, code: "LWP", name: "Leave without pay", daysPerYear: null, isPaid: false };
const types = [CL, LWP];
const rules: Rules = { payDayBasis: "MONTH_DAYS", latesPerDay: 3, lateLeaveTypeId: 1, lateFineAmount: 100, unmarkedAs: "PRESENT" };
const components: Component[] = [
  { id: 1, name: "Basic salary", kind: "EARNING", calc: "FIXED", percent: null, percentOf: null, maxAmount: null, prorate: true, isBasic: true, order: 1 },
  { id: 2, name: "Allowance", kind: "EARNING", calc: "FIXED", percent: null, percentOf: null, maxAmount: null, prorate: true, isBasic: false, order: 2 },
  { id: 3, name: "PF", kind: "DEDUCTION", calc: "PERCENT", percent: 12, percentOf: "BASIC", maxAmount: 1800, prorate: false, isBasic: false, order: 3 },
];
const rec = (date: string, status: AttRec["status"], extra: Partial<AttRec> = {}): AttRec => ({ date, status, leaveTypeId: null, lateFine: false, ...extra });

// November 2026: 30 days. Sundays 1, 8, 15, 22, 29; 2nd Saturday = 14th.
const off = staffOffDays("2026-11-01", "2026-11-30", { sundayOff: true, offSaturdays: [2] }, [{ startDate: "2026-11-09", endDate: "2026-11-09", title: "Holiday" }]);
assert.equal(off.size, 7, "5 Sundays + 2nd Saturday + 1 holiday");
assert.equal(off.get("2026-11-14"), "2nd Saturday");

// 1. Everything present → full salary, PF capped.
{
  const walk = walkMonth({ month: "2026-11", off, records: [], types, rules, usedBefore: {} });
  assert.equal(walk.workingDays, 23);
  assert.equal(walk.unmarked, 23);
  assert.equal(walk.unpaidDays, 0);
  const p = computePayslip({ month: "2026-11", walk, rules, off, components, amounts: { "1": 20000, "2": 3000 }, holdRules: [], releases: [], adjustments: [] });
  assert.equal(p.gross, 23000);
  assert.deepEqual(p.deductions, [{ label: "PF", amount: 1800 }], "12% of 20000 = 2400, capped at 1800");
  assert.equal(p.net, 21200);
}

// 2. Leave and lates: 2 CL, 4 lates (one fined) → 1 day from CL; 1 absent; 1 half day.
{
  const records = [
    rec("2026-11-02", "LEAVE", { leaveTypeId: 1 }),
    rec("2026-11-03", "LEAVE", { leaveTypeId: 1 }),
    rec("2026-11-04", "LATE"),
    rec("2026-11-05", "LATE", { lateFine: true }),
    rec("2026-11-06", "LATE"),
    rec("2026-11-07", "LATE"),
    rec("2026-11-10", "ABSENT"),
    rec("2026-11-11", "HALF_DAY"),
    rec("2026-11-01", "ABSENT"), // a Sunday: ignored
  ];
  const walk = walkMonth({ month: "2026-11", off, records, types, rules, usedBefore: { 1: 5 } });
  assert.equal(walk.leave.CL.paid, 2);
  assert.equal(walk.lateToLeave, 1);
  assert.equal(walk.used[1], 8, "5 before + 2 leave + 1 from lates");
  assert.equal(walk.unpaidDays, 1.5, "absent + half day");
  const p = computePayslip({ month: "2026-11", walk, rules, off, components, amounts: { "1": 30000 }, holdRules: [], releases: [], adjustments: [{ label: "Incentive: admissions", amount: 500, kind: "ADD" }] });
  assert.equal(p.paidDays, 28.5);
  assert.equal(p.gross, 28500, "30000 × 28.5 / 30");
  assert.deepEqual(
    p.deductions.map((d) => d.label),
    ["PF", "Late fine (1 × ₹100)"]
  );
  assert.equal(p.deductions[0].amount, 1800);
  assert.equal(p.net, 28500 + 500 - 1800 - 100);
}

// 3. CL runs out: 11 used before, 2 leave days → 1 paid, 1 unpaid; 3 lates → unpaid.
{
  const records = [rec("2026-11-02", "LEAVE", { leaveTypeId: 1 }), rec("2026-11-03", "LEAVE", { leaveTypeId: 1 }), rec("2026-11-04", "LATE"), rec("2026-11-05", "LATE"), rec("2026-11-06", "LATE")];
  const walk = walkMonth({ month: "2026-11", off, records, types, rules, usedBefore: { 1: 11 } });
  assert.equal(walk.leave.CL.paid, 1);
  assert.equal(walk.leave.CL.unpaid, 1);
  assert.equal(walk.lateUnpaid, 1);
  assert.equal(walk.unpaidDays, 2);
}

// 4. Joined mid-month (16th) → paid for 15 of 30 days. Unpaid leave type → unpaid.
{
  const walk = walkMonth({ month: "2026-11", off, joiningDate: "2026-11-16", records: [rec("2026-11-17", "LEAVE", { leaveTypeId: 2 })], types, rules, usedBefore: {} });
  assert.equal(walk.notEmployedDays, 15);
  const p = computePayslip({ month: "2026-11", walk, rules, off, joiningDate: "2026-11-16", components, amounts: { "1": 30000 }, holdRules: [], releases: [], adjustments: [] });
  assert.equal(p.paidDays, 14, "30 − 15 not employed − 1 unpaid leave");
  assert.equal(p.gross, 14000);
}

// 5. Summer hold: 20 May – 30 Jun held to December; release later adds it back.
{
  const may = staffOffDays("2026-05-01", "2026-05-31", { sundayOff: true, offSaturdays: [2] }, [{ startDate: "2026-05-20", endDate: "2026-06-30", title: "Summer vacation" }]);
  const walk = walkMonth({ month: "2026-05", off: may, records: [], types, rules, usedBefore: {} });
  const holdRules = [{ id: 9, name: "Summer vacation", fromDate: "2026-05-20", toDate: "2026-06-30", releaseMonth: "2026-12" }];
  const p = computePayslip({ month: "2026-05", walk, rules, off: may, components, amounts: { "1": 31000 }, holdRules, releases: [], adjustments: [] });
  assert.equal(p.gross, 31000, "vacation days are paid days off");
  assert.equal(p.holds.length, 1);
  assert.equal(p.holds[0].days, 12, "20–31 May");
  assert.equal(p.holds[0].amount, 12000);
  assert.equal(p.net, 31000 - 1800 - 12000);

  const dec = computePayslip({ month: "2026-12", walk: walkMonth({ month: "2026-12", off: new Map(), records: [], types, rules, usedBefore: {} }), rules, off: new Map(), components, amounts: { "1": 31000 }, holdRules: [], releases: [{ holdId: 1, label: "Summer vacation", fromMonth: "2026-05", amount: 12000 }], adjustments: [] });
  assert.equal(dec.releases[0].amount, 12000);
  assert.equal(dec.net, 31000 - 1800 + 12000);
}

// 6. Working-days basis and unmarked counted as absent.
{
  const walk = walkMonth({ month: "2026-11", off, records: [rec("2026-11-02", "PRESENT")], types, rules: { ...rules, unmarkedAs: "ABSENT", payDayBasis: "WORKING_DAYS" }, usedBefore: {} });
  assert.equal(walk.unpaidDays, 22);
  const p = computePayslip({ month: "2026-11", walk, rules: { ...rules, payDayBasis: "WORKING_DAYS" }, off, components: components.slice(0, 1), amounts: { "1": 23000 }, holdRules: [], releases: [], adjustments: [] });
  assert.equal(p.basisDays, 23);
  assert.equal(p.gross, 1000);
}

console.log("payroll calc: all checks passed");
