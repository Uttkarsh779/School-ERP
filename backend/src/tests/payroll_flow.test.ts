import "dotenv/config";
import assert from "node:assert/strict";
import { prisma } from "../config/prisma";
import { saveDay, getMonth, getDay as getAttendanceDay } from "../modules/staffAttendance/service";
import * as payroll from "../modules/payroll/service";
import { getDay as getSubDay, assign } from "../modules/substitution/service";
import { applyForLeave, decideLeave } from "../modules/leaves/service";
import { loadStaffOff, todayIso } from "../modules/payroll/data";
import { trackTestRows, uniqueTag } from "./helpers/testData";

// Staff attendance → payroll → holds/releases → substitution → leave, end to end, with
// throwaway ZZTEST staff in March/May 2019 (no real month is touched; nobody real has a
// salary in 2019, so the runs only contain the test people). Everything is removed at the end.
const rejects = (p: Promise<unknown>, re: RegExp) => assert.rejects(p, (e: any) => re.test(e.message));

const main = async () => {
  const rows = trackTestRows();
  const tag = uniqueTag();
  const runIds: number[] = [];
  const holdRuleIds: number[] = [];
  try {
    for (const m of ["2019-03", "2019-05"]) {
      if (await prisma.payrollRun.findUnique({ where: { month: m } })) throw new Error(`A payroll for ${m} already exists — remove it before running this test`);
    }
    const mkUser = async (n: string, role: "SUPER_ADMIN" | "TEACHER") =>
      rows.add("User", await prisma.user.create({ data: { email: `${tag.toLowerCase()}-${n}@test.local`, passwordHash: "x", role, name: `${tag} ${n}`, isActive: false } }));
    const admin = await mkUser("admin", "SUPER_ADMIN");
    const actor = { id: admin.id, role: "SUPER_ADMIN" as const };
    const tUser = await mkUser("teacher", "TEACHER");
    const sUser = await mkUser("sub", "TEACHER");
    const teacher = rows.add("teachers", await prisma.staff.create({ data: { userId: tUser.id, staffCategory: "TEACHER", joiningDate: new Date("2018-01-01"), bankAccountNo: "1234567890", bankIfsc: "SBIN0000001" } }));
    const sub = rows.add("teachers", await prisma.staff.create({ data: { userId: sUser.id, staffCategory: "TEACHER", joiningDate: new Date("2018-01-01") } }));
    const cl = await prisma.staffLeaveType.findUniqueOrThrow({ where: { code: "CL" } });
    const basic = await prisma.salaryComponent.findFirstOrThrow({ where: { isBasic: true } });

    // --- Salary ---
    await payroll.setSalary(actor, teacher.id, { effectiveFrom: "2018-04-01", amounts: { [basic.id]: 31000 } });
    await payroll.setSalary(actor, sub.id, { effectiveFrom: "2018-04-01", amounts: { [basic.id]: 15500 } });

    // --- Attendance, March 2019 (31 days; Sundays 3/10/17/24/31 + 2nd Saturday 9th off) ---
    await saveDay(admin, {
      date: "2019-03-04",
      entries: [
        { staffId: teacher.id, status: "ABSENT" },
        { staffId: sub.id, status: "PRESENT", inTime: "07:20" },
      ],
    });
    for (const d of ["2019-03-05", "2019-03-06", "2019-03-07"]) await saveDay(admin, { date: d, entries: [{ staffId: teacher.id, status: "LATE", lateFine: d === "2019-03-07" }] });
    await saveDay(admin, { date: "2019-03-08", entries: [{ staffId: teacher.id, status: "LEAVE", leaveTypeId: cl.id }] });
    await rejects(saveDay(admin, { date: "2019-03-11", entries: [{ staffId: teacher.id, status: "LEAVE" }] }), /leave type/);
    await rejects(saveDay(admin, { date: "2019-03-11", entries: [{ staffId: teacher.id, status: "LATE", inTime: "7.45" }] }), /time like/);

    const month = await getMonth("2019-03");
    const mine = month.staff.find((s) => s.id === teacher.id)!;
    assert.equal(mine.marks["2019-03-04"], "A");
    assert.equal(mine.marks["2019-03-08"], "CL");
    assert.equal(mine.summary.lateToLeave, 1);
    assert.equal(mine.balances.find((b) => b.code === "CL")!.used, 2, "1 leave day + 1 from 3 lates");

    // --- Substitution on Monday 4 March 2019 (teacher absent) ---
    const current = await prisma.academicSession.findFirstOrThrow({ where: { isCurrent: true } });
    const cs = rows.add("ClassSection", await prisma.classSection.create({ data: { sessionId: current.id, className: "ZZ Test", section: tag } }));
    const slot = rows.add("TimetableSlot", await prisma.timetableSlot.create({ data: { classSectionId: cs.id, dayOfWeek: 1, periodNumber: 12, staffId: teacher.id } }));
    const day = await getSubDay("2019-03-04");
    const away = day.away.find((a) => a.staffId === teacher.id);
    assert.ok(away, "absent teacher listed");
    const period = away!.periods.find((p) => p.slotId === slot.id)!;
    assert.ok(period.free.some((f) => f.staffId === sub.id), "present teacher offered as cover");
    await assign(admin, { date: "2019-03-04", slotId: slot.id, substituteStaffId: sub.id, note: "ZZ test" });
    await rejects(assign(admin, { date: "2019-03-04", slotId: slot.id, substituteStaffId: teacher.id }), /own period/);
    await rejects(assign(admin, { date: "2019-03-05", slotId: slot.id, substituteStaffId: sub.id }), /day of the week/);
    const after = await getSubDay("2019-03-04");
    assert.equal(after.away.find((a) => a.staffId === teacher.id)!.periods.find((p) => p.slotId === slot.id)!.substitute?.staffId, sub.id);

    // --- Payroll, March 2019 ---
    const hold = await prisma.salaryHoldRule.create({ data: { name: `${tag} hold`, fromDate: new Date("2019-03-25"), toDate: new Date("2019-03-31"), releaseMonth: "2019-05", staffCategories: ["TEACHER"] } });
    holdRuleIds.push(hold.id);
    const run = await payroll.createRun(actor, { month: "2019-03" });
    runIds.push(run.id);
    assert.ok(run.payslips.every((p) => [teacher.id, sub.id].includes(p.staffId)), "only the test people have 2019 salaries");
    let slip = run.payslips.find((p) => p.staffId === teacher.id)!;
    assert.equal(slip.gross, 30000, "31000 − 1 absent day");
    const calc = slip.data.calc;
    assert.equal(calc.holds[0].amount, 7000, "25–31 March held");
    assert.deepEqual(calc.deductions.map((d: any) => d.label), ["Late fine (1 × ₹100)"]);
    assert.equal(slip.net, 30000 - 100 - 7000);

    const r2 = await payroll.updatePayslip(actor, slip.id, { adjustments: [{ label: "Incentive", amount: 500, kind: "ADD" }] });
    slip = r2.payslips.find((p) => p.staffId === teacher.id)!;
    assert.equal(slip.net, 30000 - 100 - 7000 + 500);
    await rejects(payroll.markPaid(actor, run.id, { paidOn: "2019-04-10", paymentMode: "BANK_TRANSFER", payslipIds: [slip.id] }), /Finalize/);

    await payroll.finalizeRun(actor, run.id);
    assert.equal(await prisma.salaryHold.count({ where: { payslip: { runId: run.id } } }), 2, "both test teachers fall under the hold rule");
    await rejects(saveDay(admin, { date: "2019-03-12", entries: [{ staffId: teacher.id, status: "ABSENT" }] }), /locked/);

    // --- May 2019: the held amount comes back ---
    const may = await payroll.createRun(actor, { month: "2019-05" });
    runIds.push(may.id);
    const maySlip = may.payslips.find((p) => p.staffId === teacher.id)!;
    assert.equal(maySlip.data.calc.releases[0].amount, 7000);
    await payroll.finalizeRun(actor, may.id);
    await rejects(payroll.reopenRun(actor, run.id, "test"), /already paid out/);
    await payroll.reopenRun(actor, may.id, "test");
    await payroll.reopenRun(actor, run.id, "test");
    assert.equal(await prisma.salaryHold.count({ where: { payslip: { runId: run.id } } }), 0);
    await payroll.finalizeRun(actor, run.id);

    // --- Payment ---
    const paid = await payroll.markPaid(actor, run.id, { paidOn: "2019-04-10", paymentMode: "BANK_TRANSFER", paymentRef: "UTR1", payslipIds: [slip.id] });
    assert.equal(paid.marked, 1);
    await rejects(payroll.reopenRun(actor, run.id, "test"), /marked paid/);
    await payroll.unmarkPaid(actor, slip.id, "test");

    // --- Own payslips ---
    const own = await payroll.myPayslips({ id: tUser.id });
    assert.equal(own.length, 1, "only the finalized March slip (May is a draft)");
    await rejects(payroll.getPayslip({ id: sUser.id, role: "TEACHER" }, slip.id), /not found/);

    // --- Staff leave: type required, "most days at a time", approval marks attendance ---
    const today = todayIso();
    const ahead = [...(await loadStaffOff(today, new Date(Date.parse(today) + 20 * 86_400_000).toISOString().slice(0, 10))).keys()];
    const working: string[] = [];
    for (let t = Date.parse(today) + 86_400_000; working.length < 5; t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (!ahead.includes(d)) working.push(d);
    }
    const tActor = { id: tUser.id, role: "TEACHER" as const };
    await rejects(applyForLeave(tActor, { fromDate: working[0], toDate: working[0], reason: "ZZ test leave" }), /type of leave/);
    await rejects(applyForLeave(tActor, { fromDate: working[0], toDate: working[4], reason: "ZZ test leave", leaveTypeId: cl.id }), /at most 3/);
    const req = await applyForLeave(tActor, { fromDate: working[0], toDate: working[0], reason: "ZZ test leave", leaveTypeId: cl.id });
    rows.add("LeaveRequest", req);
    await decideLeave(actor, req.id, true);
    const mark = await prisma.staffAttendance.findUnique({ where: { staffId_date: { staffId: teacher.id, date: new Date(`${working[0]}T00:00:00Z`) } } });
    assert.equal(mark?.status, "LEAVE");
    assert.equal(mark?.leaveTypeId, cl.id);
    const dayView = await getAttendanceDay(working[0]);
    assert.ok(dayView.staff.find((s) => s.id === teacher.id)?.approvedLeave, "approved leave shows on the register");

    console.log("payroll flow: all checks passed");
  } finally {
    if (runIds.length) await prisma.payrollRun.deleteMany({ where: { id: { in: runIds } } });
    if (holdRuleIds.length) await prisma.salaryHoldRule.deleteMany({ where: { id: { in: holdRuleIds } } });
    await rows.remove();
    await prisma.$disconnect();
  }
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
