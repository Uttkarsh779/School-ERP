import "dotenv/config";
import "./helpers/noPush";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import jwt from "jsonwebtoken";
import app from "../app";
import { prisma } from "../config/prisma";
import { loadStaffOff, todayIso } from "../modules/payroll/data";
import { trackTestRows, uniqueTag } from "./helpers/testData";

// Staff attendance, leave, substitution and payroll over HTTP, as each role would use them.
// Part 1: who can reach what (reads, or writes that fail validation, so nothing real changes).
// Part 2: the daily flow with throwaway ZZTEST people: leave applied and decided by the right
// people, the register, cover arranged by the office and seen by the substitute, own pages.
// Everything created is removed at the end.

const secret = () => process.env.JWT_SECRET || "fallback_jwt_secret_key";
const tokenFor = (id: number, role: string) => jwt.sign({ id, email: `${role}-${id}@t.local`, role }, secret());

let base = "";
const call = (method: string, path: string, token: string, body?: unknown) =>
  fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, json: (await r.json().catch(() => ({}))) as any }));

const ROLES = ["SUPER_ADMIN", "ADMIN", "PRINCIPAL", "ACCOUNTANT", "TEACHER", "STUDENT"] as const;
type R = (typeof ROLES)[number];

const main = async () => {
  const server: Server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const rows = trackTestRows();
  const tag = uniqueTag();
  let failures = 0;
  const check = (label: string, ok: boolean, detail = "") => {
    if (!ok) {
      failures += 1;
      console.log(`  FAIL ${label} ${detail}`);
    }
  };

  try {
    // ---------------- Part 1: access matrix ----------------
    const today = todayIso();
    const month = today.slice(0, 7);
    const OFFICE: R[] = ["SUPER_ADMIN", "ADMIN", "PRINCIPAL"];
    const STAFF: R[] = ["SUPER_ADMIN", "ADMIN", "PRINCIPAL", "ACCOUNTANT", "TEACHER"];
    const SA: R[] = ["SUPER_ADMIN"];
    const matrix: Array<[string, string, R[], unknown?]> = [
      ["GET", "/api/staff-attendance/leave-types", STAFF],
      ["GET", "/api/staff-attendance/me/balances", STAFF],
      ["GET", `/api/staff-attendance/day?date=${today}`, OFFICE],
      ["PUT", "/api/staff-attendance/day", OFFICE, { date: "2999-01-01", entries: [] }],
      ["GET", `/api/staff-attendance/month?month=${month}`, OFFICE],
      ["GET", "/api/staff-attendance/person/999999", OFFICE],
      ["GET", "/api/staff-attendance/balances/999999", OFFICE],
      ["GET", "/api/substitution/mine", STAFF],
      ["GET", `/api/substitution/day?date=${today}`, OFFICE],
      ["PUT", "/api/substitution", OFFICE, { date: today, slotId: 0 }],
      ["GET", `/api/substitution/report?month=${month}`, OFFICE],
      ["GET", "/api/payroll/me", STAFF],
      ["GET", "/api/payroll/payslips/999999", STAFF],
      ["GET", "/api/payroll/settings", SA],
      ["PUT", "/api/payroll/settings/rules", SA, { latesPerDay: -1 }],
      ["POST", "/api/payroll/settings/leave-types", SA, { code: "" }],
      ["POST", "/api/payroll/settings/components", SA, { name: "" }],
      ["POST", "/api/payroll/settings/hold-rules", SA, {}],
      ["GET", "/api/payroll/salaries", SA],
      ["PUT", "/api/payroll/salaries/999999", SA, {}],
      ["GET", "/api/payroll/holds", SA],
      ["GET", "/api/payroll/runs", SA],
      ["POST", "/api/payroll/runs", SA, { month: "2999-01" }],
      ["GET", "/api/payroll/runs/999999", SA],
      ["POST", "/api/payroll/runs/999999/pay", SA, {}],
      ["GET", "/api/payroll/runs/999999/export?kind=bank", SA],
      ["GET", "/api/leaves", OFFICE],
    ];
    for (const [method, path, allowed, body] of matrix) {
      for (const role of ROLES) {
        const r = await call(method, path, tokenFor(999999, role), body);
        const ok = allowed.includes(role) ? r.status !== 403 && r.status !== 401 && r.status < 500 : r.status === 403;
        check(`${role} ${method} ${path}`, ok, `→ ${r.status} ${r.json?.message ?? ""}`);
      }
    }
    console.log(`access matrix: ${matrix.length} routes × ${ROLES.length} roles checked`);

    // ---------------- Part 2: the daily flow ----------------
    const mkUser = async (n: string, role: R) =>
      rows.add("User", await prisma.user.create({ data: { email: `${tag.toLowerCase()}-${n}@test.local`, passwordHash: "x", role, name: `${tag} ${n}`, isActive: false } }));
    const mkStaff = async (userId: number, staffCategory: string) =>
      rows.add("teachers", await prisma.staff.create({ data: { userId, staffCategory: staffCategory as any, joiningDate: new Date("2018-01-01") } }));
    const saU = await mkUser("owner", "SUPER_ADMIN");
    const prU = await mkUser("principal", "PRINCIPAL");
    const adU = await mkUser("office", "ADMIN");
    const acU = await mkUser("accounts", "ACCOUNTANT");
    const t1U = await mkUser("teacher1", "TEACHER");
    const t2U = await mkUser("teacher2", "TEACHER");
    const pr = await mkStaff(prU.id, "PRINCIPAL");
    const ad = await mkStaff(adU.id, "OFFICE_STAFF");
    await mkStaff(acU.id, "ACCOUNTANT");
    const t1 = await mkStaff(t1U.id, "TEACHER");
    const t2 = await mkStaff(t2U.id, "TEACHER");
    const tok = {
      sa: tokenFor(saU.id, "SUPER_ADMIN"),
      pr: tokenFor(prU.id, "PRINCIPAL"),
      ad: tokenFor(adU.id, "ADMIN"),
      ac: tokenFor(acU.id, "ACCOUNTANT"),
      t1: tokenFor(t1U.id, "TEACHER"),
      t2: tokenFor(t2U.id, "TEACHER"),
    };
    const cl = await prisma.staffLeaveType.findUniqueOrThrow({ where: { code: "CL" } });

    // Upcoming staff working days (no Sundays / off Saturdays / holidays), Monday–Saturday.
    const horizon = new Date(Date.parse(today) + 40 * 86_400_000).toISOString().slice(0, 10);
    const off = await loadStaffOff(today, horizon);
    const working: string[] = [];
    for (let t = Date.parse(today) + 86_400_000; working.length < 8; t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (!off.has(d)) working.push(d);
    }
    const leaveDay = working[1];
    const sunday = (() => {
      for (let t = Date.parse(today) + 86_400_000; ; t += 86_400_000) if (new Date(t).getUTCDay() === 0) return new Date(t).toISOString().slice(0, 10);
    })();

    // Leave: teacher applies (type required, at most 3 CL at a time).
    let r = await call("POST", "/api/leaves", tok.t1, { fromDate: leaveDay, toDate: leaveDay, reason: "ZZ test leave" });
    check("leave without a type is refused", r.status === 400, `${r.status}`);
    r = await call("POST", "/api/leaves", tok.t1, { fromDate: working[1], toDate: working[5], reason: "ZZ test leave", leaveTypeId: cl.id });
    check("CL over 3 days at once refused", r.status === 400 && /at most 3/.test(r.json.message), `${r.status} ${r.json.message}`);
    r = await call("POST", "/api/leaves", tok.t1, { fromDate: leaveDay, toDate: leaveDay, reason: "ZZ test leave", leaveTypeId: cl.id });
    check("teacher applies CL", r.status === 201, `${r.status} ${r.json.message}`);
    const t1Leave = r.json.data.id;
    rows.add("LeaveRequest", { id: t1Leave });
    r = await call("PATCH", `/api/leaves/${t1Leave}/decision`, tok.t2, { approved: true });
    check("another teacher can't approve staff leave", r.status === 403, `${r.status}`);
    r = await call("PATCH", `/api/leaves/${t1Leave}/decision`, tok.ac, { approved: true });
    check("accountant can't approve leave", r.status === 403, `${r.status}`);

    // Office person applies; can't approve their own; principal can.
    r = await call("POST", "/api/leaves", tok.ad, { fromDate: working[3], toDate: working[3], reason: "ZZ office leave", leaveTypeId: cl.id });
    check("office applies leave", r.status === 201, `${r.status} ${r.json.message}`);
    const adLeave = r.json.data.id;
    rows.add("LeaveRequest", { id: adLeave });
    r = await call("PATCH", `/api/leaves/${adLeave}/decision`, tok.ad, { approved: true });
    check("no one approves their own leave", r.status === 403, `${r.status}`);
    r = await call("PATCH", `/api/leaves/${adLeave}/decision`, tok.pr, { approved: true });
    check("principal approves office leave", r.status === 200, `${r.status} ${r.json.message}`);

    // Principal applies; office can't decide it, Super Admin can.
    r = await call("POST", "/api/leaves", tok.pr, { fromDate: working[4], toDate: working[4], reason: "ZZ principal leave", leaveTypeId: cl.id });
    check("principal applies leave", r.status === 201, `${r.status} ${r.json.message}`);
    const prLeave = r.json.data.id;
    rows.add("LeaveRequest", { id: prLeave });
    r = await call("PATCH", `/api/leaves/${prLeave}/decision`, tok.ad, { approved: true });
    check("office can't decide the principal's leave", r.status === 403, `${r.status}`);
    r = await call("PATCH", `/api/leaves/${prLeave}/decision`, tok.sa, { approved: false, note: "ZZ" });
    check("super admin decides the principal's leave", r.status === 200, `${r.status} ${r.json.message}`);

    // Principal approves the teacher's leave → the register shows it.
    r = await call("PATCH", `/api/leaves/${t1Leave}/decision`, tok.pr, { approved: true });
    check("principal approves teacher leave", r.status === 200 && r.json.data.attendanceMarked === 1, `${r.status} ${JSON.stringify(r.json.data?.attendanceMarked)}`);
    const mark = await prisma.staffAttendance.findUnique({ where: { staffId_date: { staffId: t1.id, date: new Date(`${leaveDay}T00:00:00Z`) } } });
    check("approved leave lands in the register as CL", mark?.status === "LEAVE" && mark.leaveTypeId === cl.id);

    // Register: office marks today; future dates refused; teacher can't.
    r = await call("PUT", "/api/staff-attendance/day", tok.ad, { date: today, entries: [{ staffId: t2.id, status: "LATE", inTime: "07:50", lateFine: true }] });
    check("office marks today's register", r.status === 200, `${r.status} ${r.json.message}`);
    r = await call("PUT", "/api/staff-attendance/day", tok.ad, { date: working[0], entries: [{ staffId: t2.id, status: "PRESENT" }] });
    check("future date refused", r.status === 400, `${r.status}`);
    r = await call("PUT", "/api/staff-attendance/day", tok.t1, { date: today, entries: [{ staffId: t1.id, status: "PRESENT" }] });
    check("teacher can't mark the register", r.status === 403, `${r.status}`);
    r = await call("GET", `/api/staff-attendance/day?date=${today}`, tok.pr);
    const t2Row = r.json.data?.staff?.find((s: any) => s.id === t2.id);
    check("principal sees the day register", r.status === 200 && t2Row?.record?.status === "LATE" && t2Row.record.lateFine === true, `${r.status}`);
    r = await call("GET", `/api/staff-attendance/me?month=${month}`, tok.t2);
    check("teacher sees own month", r.status === 200 && r.json.data.summary.late >= 1, `${r.status}`);
    r = await call("GET", "/api/staff-attendance/me/balances", tok.t1);
    check("teacher sees own CL balance", r.status === 200 && r.json.data.some((b: any) => b.code === "CL"), `${r.status}`);

    // Substitution on the leave day: a period of teacher 1 in a throwaway class.
    const current = await prisma.academicSession.findFirstOrThrow({ where: { isCurrent: true } });
    const cs = rows.add("ClassSection", await prisma.classSection.create({ data: { sessionId: current.id, className: "ZZ Test", section: tag } }));
    const dow = new Date(`${leaveDay}T00:00:00Z`).getUTCDay();
    const slot = rows.add("TimetableSlot", await prisma.timetableSlot.create({ data: { classSectionId: cs.id, dayOfWeek: dow, periodNumber: 13, staffId: t1.id } }));
    r = await call("GET", `/api/substitution/day?date=${leaveDay}`, tok.ad);
    const away = r.json.data?.away?.find((a: any) => a.staffId === t1.id);
    const period = away?.periods?.find((p: any) => p.slotId === slot.id);
    check("teacher on approved leave listed as away", r.status === 200 && !!period, `${r.status}`);
    check("free teacher offered for the period", !!period?.free?.some((f: any) => f.staffId === t2.id));
    r = await call("PUT", "/api/substitution", tok.t2, { date: leaveDay, slotId: slot.id, substituteStaffId: t2.id });
    check("teacher can't arrange cover", r.status === 403, `${r.status}`);
    r = await call("PUT", "/api/substitution", tok.ad, { date: leaveDay, slotId: slot.id, substituteStaffId: t1.id });
    check("absent teacher can't cover own period", r.status === 400, `${r.status}`);
    r = await call("PUT", "/api/substitution", tok.ad, { date: leaveDay, slotId: slot.id, substituteStaffId: t2.id, note: "ZZ" });
    check("office arranges cover", r.status === 200, `${r.status} ${r.json.message}`);
    r = await call("GET", "/api/substitution/mine", tok.t2);
    check("substitute sees the cover period", r.status === 200 && r.json.data.some((c: any) => c.date === leaveDay && c.periodNumber === 13), `${r.status}`);
    r = await call("PUT", "/api/substitution", tok.pr, { date: sunday, slotId: slot.id, substituteStaffId: t2.id });
    check("no cover on a different weekday / Sunday", r.status === 400, `${r.status}`);
    // Office person is on approved leave on working[3]: can't be picked as cover that day.
    const slot2 = rows.add("TimetableSlot", await prisma.timetableSlot.create({ data: { classSectionId: cs.id, dayOfWeek: new Date(`${working[3]}T00:00:00Z`).getUTCDay(), periodNumber: 14, staffId: t1.id } }));
    r = await call("PUT", "/api/substitution", tok.pr, { date: working[3], slotId: slot2.id, substituteStaffId: ad.id });
    check("someone on approved leave can't be picked as cover", r.status === 409, `${r.status} ${r.json.message}`);
    r = await call("PUT", "/api/substitution", tok.pr, { date: leaveDay, slotId: slot.id, substituteStaffId: null });
    check("principal removes the cover", r.status === 200, `${r.status}`);

    // Substitution in-charge: a ticked teacher may arrange cover; the tick off again, they can't.
    r = await call("GET", "/api/substitution/access", tok.t2);
    check("unticked teacher can't arrange", r.status === 200 && r.json.data.canArrange === false, `${r.status}`);
    await prisma.staff.update({ where: { id: t2.id }, data: { isSubstitutionInCharge: true } });
    r = await call("GET", "/api/substitution/access", tok.t2);
    check("ticked teacher can arrange", r.json.data?.canArrange === true);
    r = await call("GET", `/api/substitution/day?date=${leaveDay}`, tok.t2);
    check("in-charge sees the arrangement", r.status === 200 && r.json.data.away.some((a: any) => a.staffId === t1.id), `${r.status}`);
    r = await call("PUT", "/api/substitution", tok.t2, { date: leaveDay, slotId: slot.id, substituteStaffId: t2.id });
    check("in-charge arranges cover", r.status === 200, `${r.status} ${r.json.message}`);
    r = await call("GET", `/api/substitution/report?month=${leaveDay.slice(0, 7)}`, tok.t2);
    check("in-charge sees the monthly count", r.status === 200 && r.json.data.teachers.some((x: any) => x.staffId === t2.id), `${r.status}`);
    r = await call("GET", `/api/staff-attendance/day?date=${today}`, tok.t2);
    check("in-charge still can't open the staff register", r.status === 403, `${r.status}`);
    await prisma.staff.update({ where: { id: t2.id }, data: { isSubstitutionInCharge: false } });
    r = await call("GET", `/api/substitution/day?date=${leaveDay}`, tok.t2);
    check("tick removed → no access", r.status === 403, `${r.status}`);

    // Timetable changes: past cover is kept (with its own copy of period/class), upcoming cover
    // for a period whose teacher changed, or that was deleted, is dropped.
    {
      const offBack = await loadStaffOff(new Date(Date.parse(today) - 7 * 86_400_000).toISOString().slice(0, 10), today);
      let pastDay = "";
      for (let t = Date.parse(today) - 86_400_000; t >= Date.parse(today) - 6 * 86_400_000 && !pastDay; t -= 86_400_000) {
        const d = new Date(t).toISOString().slice(0, 10);
        if (!offBack.has(d)) pastDay = d;
      }
      const slot3 = rows.add("TimetableSlot", await prisma.timetableSlot.create({ data: { classSectionId: cs.id, dayOfWeek: new Date(`${pastDay}T00:00:00Z`).getUTCDay(), periodNumber: 15, staffId: t1.id } }));
      r = await call("PUT", "/api/substitution", tok.ad, { date: pastDay, slotId: slot3.id, substituteStaffId: t2.id });
      check("office records past cover", r.status === 200, `${r.status} ${r.json.message}`);
      r = await call("DELETE", `/api/timetable/${slot3.id}`, tok.ad);
      check("period deleted from the timetable", r.status < 300, `${r.status}`);
      const kept = await prisma.substitution.findFirst({ where: { substituteStaffId: t2.id, date: new Date(`${pastDay}T00:00:00Z`) } });
      check("past cover kept after the period is deleted", !!kept && kept.timetableSlotId === null && kept.periodNumber === 15 && kept.classLabel === `ZZ Test - ${tag}`, JSON.stringify(kept));
      if (kept) rows.add("Substitution", kept);
      r = await call("GET", `/api/substitution/report?month=${pastDay.slice(0, 7)}`, tok.ad);
      check("monthly count still includes it", r.json.data?.teachers?.some((x: any) => x.staffId === t2.id && x.covered >= 1), JSON.stringify(r.json.data?.teachers));

      // Upcoming cover on leaveDay (arranged by the in-charge above): the teacher of the period changes.
      const upcoming = await prisma.substitution.count({ where: { timetableSlotId: slot.id } });
      check("upcoming cover exists before the change", upcoming === 1, `${upcoming}`);
      r = await call("POST", "/api/timetable", tok.ad, { classSectionId: cs.id, dayOfWeek: slot.dayOfWeek, periodNumber: slot.periodNumber, staffId: pr.id });
      check("period's teacher changed", r.status < 300, `${r.status} ${r.json.message}`);
      check("upcoming cover for the old teacher dropped", (await prisma.substitution.count({ where: { timetableSlotId: slot.id } })) === 0);
      await prisma.timetableSlot.update({ where: { id: slot.id }, data: { staffId: t1.id } });
    }

    // Cancelling approved leave.
    r = await call("PATCH", `/api/leaves/${t1Leave}/cancel`, tok.t2, {});
    check("another teacher can't cancel it", r.status === 404, `${r.status}`);
    r = await call("PATCH", `/api/leaves/${t1Leave}/cancel`, tok.ac, { reason: "ZZ" });
    check("accountant can't cancel it", r.status === 404, `${r.status}`);
    r = await call("PATCH", `/api/leaves/${t1Leave}/cancel`, tok.t1, {});
    check("teacher withdraws approved leave before it starts", r.status === 200 && r.json.data.status === "CANCELLED" && r.json.data.attendanceCleared === 1, `${r.status} ${r.json.message}`);
    check("its Leave mark is gone", !(await prisma.staffAttendance.findUnique({ where: { staffId_date: { staffId: t1.id, date: new Date(`${leaveDay}T00:00:00Z`) } } })));
    r = await call("PATCH", `/api/leaves/${adLeave}/cancel`, tok.pr, {});
    check("office must give a reason", r.status === 400, `${r.status}`);
    r = await call("PATCH", `/api/leaves/${adLeave}/cancel`, tok.pr, { reason: "ZZ came in" });
    check("principal cancels office leave", r.status === 200 && r.json.data.attendanceCleared === 1, `${r.status} ${r.json.message}`);
    r = await call("POST", "/api/leaves", tok.pr, { fromDate: working[6], toDate: working[6], reason: "ZZ principal leave 2", leaveTypeId: cl.id });
    const prLeave2 = r.json.data?.id;
    rows.add("LeaveRequest", { id: prLeave2 });
    r = await call("PATCH", `/api/leaves/${prLeave2}/decision`, tok.sa, { approved: true });
    check("super admin approves principal leave", r.status === 200, `${r.status}`);
    r = await call("PATCH", `/api/leaves/${prLeave2}/cancel`, tok.ad, { reason: "ZZ" });
    check("office can't cancel the principal's leave", r.status === 403, `${r.status}`);
    r = await call("PATCH", `/api/leaves/${prLeave2}/cancel`, tok.sa, { reason: "ZZ test" });
    check("super admin cancels the principal's leave", r.status === 200, `${r.status} ${r.json.message}`);
    // A leave that has already started: the teacher can't withdraw it, the office can.
    let past = "";
    const pastOff = await loadStaffOff(new Date(Date.parse(today) - 7 * 86_400_000).toISOString().slice(0, 10), today);
    for (let t = Date.parse(today) - 86_400_000; t >= Date.parse(today) - 6 * 86_400_000; t -= 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (!pastOff.has(d)) {
        past = d;
        break;
      }
    }
    if (past) {
      r = await call("POST", "/api/leaves", tok.t1, { fromDate: past, toDate: past, reason: "ZZ past leave", leaveTypeId: cl.id });
      const pastLeave = r.json.data?.id;
      rows.add("LeaveRequest", { id: pastLeave });
      r = await call("PATCH", `/api/leaves/${pastLeave}/decision`, tok.ad, { approved: true });
      check("office approves a past leave", r.status === 200, `${r.status} ${r.json.message}`);
      r = await call("PATCH", `/api/leaves/${pastLeave}/cancel`, tok.t1, {});
      check("teacher can't withdraw a leave that started", r.status === 403, `${r.status}`);
      r = await call("PATCH", `/api/leaves/${pastLeave}/cancel`, tok.ad, { reason: "ZZ was present" });
      check("office cancels a started leave", r.status === 200 && r.json.data.attendanceCleared === 1, `${r.status} ${r.json.message}`);
    }
    r = await call("PATCH", `/api/leaves/${t1Leave}/cancel`, tok.t1, {});
    check("a cancelled leave can't be cancelled again", r.status === 409, `${r.status}`);

    // Payroll: own pages for everyone on the staff; others' payslips never.
    for (const [who, t] of Object.entries(tok)) {
      if (who === "sa") continue;
      r = await call("GET", "/api/payroll/me", t);
      check(`${who} reads own payslips`, r.status === 200 && Array.isArray(r.json.data), `${r.status}`);
    }
    const anyPayslip = await prisma.payslip.findFirst({ select: { id: true } });
    if (anyPayslip) {
      r = await call("GET", `/api/payroll/payslips/${anyPayslip.id}`, tok.pr);
      check("principal can't read someone else's payslip", r.status === 404, `${r.status}`);
    }
    r = await call("GET", "/api/accounts/summary", tok.ac);
    check("accountant still reads the accounts summary", r.status === 200, `${r.status}`);

    if (failures) throw new Error(`${failures} check(s) failed`);
    console.log("staff roles: all checks passed");
  } finally {
    // Alerts the routes sent to real office users about the test people ("… applied for leave").
    await new Promise((r) => setTimeout(r, 1500));
    await prisma.notification.deleteMany({ where: { OR: [{ title: { contains: tag } }, { body: { contains: tag } }] } });
    await rows.remove();
    await new Promise<void>((r) => server.close(() => r()));
    await prisma.$disconnect();
  }
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
