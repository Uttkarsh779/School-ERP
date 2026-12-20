import { prisma } from "../../config/prisma";
import type { Role } from "../../generated/prisma/enums";
import { httpError } from "../../utils/httpError";
import { offDays } from "../calendar/service";
import { can } from "../../config/permissions";
import { assertMonthsOpen, loadStaffOff } from "../payroll/data";
import { notifyLater } from "../notifications/service";

// Leave requests.
// - Student leave: applied from the student portal; decided by the student's class teacher
//   (or an admin). On approval, each day in the range (except days off: Sundays, weekly-off
//   Saturdays and holidays from the school calendar) is marked LEAVE in
//   attendance — a day already marked PRESENT/LATE is left alone (the student came in).
// - Staff leave: applied by a staff member for themselves with a leave type (CL, LWP …);
//   decided by an admin (never by the same person), who may change the type. On approval
//   each working day is marked LEAVE in staff attendance (payroll counts it against the
//   yearly quota; beyond it, unpaid) unless the person was already marked as having come in.

type Actor = { id: number; role: Role };
const DAY = 86_400_000;
const MAX_DAYS = 30;

const parseDay = (v: unknown, field: string) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw httpError(400, `${field} must be a date (YYYY-MM-DD)`);
  const d = new Date(v);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw httpError(400, `${field} is not a valid date`);
  return d;
};

const todayUTC = () => {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

// Pure validation of a leave application — unit tested.
export const parseLeaveInput = (body: Record<string, unknown>, now = todayUTC()) => {
  const fromDate = parseDay(body.fromDate, "From date");
  const toDate = parseDay(body.toDate, "To date");
  if (toDate < fromDate) throw httpError(400, "To date can't be before the from date");
  const days = Math.round((toDate.getTime() - fromDate.getTime()) / DAY) + 1;
  if (days > MAX_DAYS) throw httpError(400, `A single request can cover at most ${MAX_DAYS} days`);
  if (fromDate.getTime() < now.getTime() - 7 * DAY) throw httpError(400, "Leave can be applied at most 7 days after it started");
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 5) throw httpError(400, "Please give a reason (at least 5 characters)");
  if (reason.length > 500) throw httpError(400, "Reason must be at most 500 characters");
  return { fromDate, toDate, reason, days };
};

const include = {
  student: { select: { id: true, name: true, rollNo: true, admissionNo: true, classSectionId: true, classSection: { select: { className: true, section: true } } } },
  staff: { select: { id: true, staffCategory: true, user: { select: { name: true } } } },
  requestedByUser: { select: { id: true, name: true } },
  decidedByUser: { select: { id: true, name: true } },
  leaveType: { select: { id: true, code: true, name: true } },
};

const shape = (r: any) => ({
  id: r.id,
  kind: r.studentId ? "STUDENT" : "STAFF",
  fromDate: r.fromDate,
  toDate: r.toDate,
  days: Math.round((new Date(r.toDate).getTime() - new Date(r.fromDate).getTime()) / DAY) + 1,
  reason: r.reason,
  status: r.status,
  createdAt: r.createdAt,
  decidedAt: r.decidedAt,
  decisionNote: r.decisionNote,
  decidedBy: r.decidedByUser?.name ?? null,
  student: r.student
    ? {
        id: r.student.id,
        name: r.student.name,
        rollNo: r.student.rollNo,
        admissionNo: r.student.admissionNo,
        classSection: r.student.classSection ? `${r.student.classSection.className} - ${r.student.classSection.section}` : null,
      }
    : null,
  staff: r.staff ? { id: r.staff.id, name: r.staff.user?.name ?? "—", category: r.staff.staffCategory } : null,
  leaveType: r.leaveType ? { id: r.leaveType.id, code: r.leaveType.code, name: r.leaveType.name } : null,
});

const iso = (d: Date) => d.toISOString().slice(0, 10);

// Working days (staff days off removed) in a range.
const staffWorkingDays = async (from: Date, to: Date) => {
  const off = await loadStaffOff(iso(from), iso(to));
  const out: Date[] = [];
  for (let t = from.getTime(); t <= to.getTime(); t += DAY) if (!off.has(iso(new Date(t)))) out.push(new Date(t));
  return out;
};

// The leave type chosen for a staff request: must exist and be active; "most days at a time".
const pickLeaveType = async (raw: unknown, from: Date, to: Date) => {
  const active = await prisma.staffLeaveType.findMany({ where: { isActive: true } });
  if (!active.length) return null;
  const type = active.find((t) => t.id === Number(raw));
  if (!type) throw httpError(400, "Choose the type of leave (CL, leave without pay …)");
  if (type.maxAtOnce) {
    const days = (await staffWorkingDays(from, to)).length;
    if (days > type.maxAtOnce) throw httpError(400, `${type.name} can be taken for at most ${type.maxAtOnce} working day${type.maxAtOnce === 1 ? "" : "s"} at a time (this request has ${days})`);
  }
  return type.id;
};

export const applyForLeave = async (actor: Actor, body: Record<string, unknown>) => {
  const input = parseLeaveInput(body);
  let target: { studentId?: number; staffId?: number };
  let leaveTypeId: number | null = null;
  if (actor.role === "STUDENT") {
    const s = await prisma.student.findUnique({ where: { userId: actor.id }, select: { id: true } });
    if (!s) throw httpError(400, "Your student record isn't linked yet");
    target = { studentId: s.id };
  } else {
    const staff = await prisma.staff.findUnique({ where: { userId: actor.id }, select: { id: true } });
    if (!staff) throw httpError(400, "Only students and staff members can apply for leave");
    target = { staffId: staff.id };
    leaveTypeId = await pickLeaveType(body.leaveTypeId, input.fromDate, input.toDate);
  }

  // No overlapping pending/approved request for the same person.
  const overlap = await prisma.leaveRequest.findFirst({
    where: {
      ...target,
      status: { in: ["PENDING", "APPROVED"] },
      fromDate: { lte: input.toDate },
      toDate: { gte: input.fromDate },
    },
  });
  if (overlap) throw httpError(409, "You already have a leave request covering some of these days");

  const created = await prisma.leaveRequest.create({
    data: { ...target, fromDate: input.fromDate, toDate: input.toDate, reason: input.reason, requestedByUserId: actor.id, leaveTypeId },
    include,
  });
  return shape(created);
};

export const listMyLeaves = async (actor: Actor) => {
  const where =
    actor.role === "STUDENT"
      ? { student: { userId: actor.id } }
      : { staff: { userId: actor.id } };
  return (await prisma.leaveRequest.findMany({ where, include, orderBy: { createdAt: "desc" }, take: 100 })).map(shape);
};

// Student leave requests for the classes this teacher is class teacher of.
export const listClassLeaves = async (actor: Actor) => {
  const staff = await prisma.staff.findUnique({ where: { userId: actor.id }, select: { id: true } });
  if (!staff) return [];
  const rows = await prisma.leaveRequest.findMany({
    where: { student: { classSection: { classTeacherId: staff.id } } },
    include,
    orderBy: [{ status: "asc" }, { fromDate: "desc" }],
    take: 200,
  });
  return rows.map(shape);
};

// Admin: everything, optionally filtered.
export const listAllLeaves = async (filters: { kind?: string; status?: string }) => {
  const where: Record<string, unknown> = {};
  if (filters.kind === "STUDENT") where.studentId = { not: null };
  if (filters.kind === "STAFF") where.staffId = { not: null };
  if (filters.status && ["PENDING", "APPROVED", "REJECTED", "CANCELLED"].includes(filters.status)) where.status = filters.status;
  return (await prisma.leaveRequest.findMany({ where, include, orderBy: [{ status: "asc" }, { fromDate: "desc" }], take: 300 })).map(shape);
};

export const decideLeave = async (actor: Actor, id: number, approved: boolean, note?: string, leaveTypeIdRaw?: unknown) => {
  const leave = await prisma.leaveRequest.findUnique({
    where: { id },
    include: { student: { select: { id: true, classSectionId: true, classSection: { select: { classTeacherId: true } } } }, staff: { select: { userId: true, user: { select: { role: true } } } } },
  });
  if (!leave) throw httpError(404, "Leave request not found");
  if (leave.status !== "PENDING") throw httpError(409, "This request has already been decided");

  const isAdmin = can(actor.role, "leaves.manage");
  if (leave.studentId) {
    if (!isAdmin) {
      const staff = await prisma.staff.findUnique({ where: { userId: actor.id }, select: { id: true } });
      if (!staff || leave.student?.classSection?.classTeacherId !== staff.id) {
        throw httpError(403, "Only this student's class teacher or an admin can decide this request");
      }
    }
  } else {
    if (!isAdmin) throw httpError(403, "Staff leave is decided by the Principal or the office");
    if (leave.staff?.userId === actor.id) throw httpError(403, "You can't decide your own leave request");
    if (leave.staff?.user.role === "PRINCIPAL" && actor.role !== "SUPER_ADMIN") throw httpError(403, "The Principal's leave is decided by the Super Admin");
  }

  const cleanNote = typeof note === "string" && note.trim() ? note.trim().slice(0, 300) : null;

  // Sundays, weekly-off Saturdays and holidays are not leave days.
  const daysOff = approved && leave.student ? await offDays(leave.fromDate, leave.toDate, "STUDENTS") : new Map<string, string>();

  // Staff: the approver may change the leave type; the days go into staff attendance.
  let staffLeaveTypeId = leave.leaveTypeId;
  let staffDays: Date[] = [];
  if (approved && leave.staffId) {
    if (leaveTypeIdRaw !== undefined && leaveTypeIdRaw !== null && leaveTypeIdRaw !== "" && Number(leaveTypeIdRaw) !== leave.leaveTypeId) {
      const t = await prisma.staffLeaveType.findUnique({ where: { id: Number(leaveTypeIdRaw) } });
      if (!t || !t.isActive) throw httpError(400, "Choose an active leave type");
      staffLeaveTypeId = t.id;
    }
    staffDays = await staffWorkingDays(leave.fromDate, leave.toDate);
    await assertMonthsOpen(staffDays.map(iso));
  }

  return prisma.$transaction(async (tx: any) => {
    // Guard in the write itself against two people deciding at once.
    const { count } = await tx.leaveRequest.updateMany({
      where: { id, status: "PENDING" },
      data: { status: approved ? "APPROVED" : "REJECTED", decidedByUserId: actor.id, decidedAt: new Date(), decisionNote: cleanNote, leaveTypeId: leave.staffId ? staffLeaveTypeId : undefined },
    });
    if (count === 0) throw httpError(409, "This request has already been decided");

    let attendanceMarked = 0;
    if (approved && leave.student) {
      for (let t = leave.fromDate.getTime(); t <= leave.toDate.getTime(); t += DAY) {
        const date = new Date(t);
        if (daysOff.has(date.toISOString().slice(0, 10))) continue;
        const existing = await tx.attendance.findUnique({ where: { studentId_date: { studentId: leave.student.id, date } } });
        if (existing && (existing.status === "PRESENT" || existing.status === "LATE")) continue;
        await tx.attendance.upsert({
          where: { studentId_date: { studentId: leave.student.id, date } },
          create: { studentId: leave.student.id, classSectionId: leave.student.classSectionId, date, status: "LEAVE", markedByUserId: actor.id },
          update: { status: "LEAVE", markedByUserId: actor.id },
        });
        attendanceMarked += 1;
      }
    }
    for (const date of staffDays) {
      const existing = await tx.staffAttendance.findUnique({ where: { staffId_date: { staffId: leave.staffId!, date } } });
      if (existing && ["PRESENT", "LATE", "DUTY", "HALF_DAY"].includes(existing.status)) continue;
      await tx.staffAttendance.upsert({
        where: { staffId_date: { staffId: leave.staffId!, date } },
        create: { staffId: leave.staffId!, date, status: "LEAVE", leaveTypeId: staffLeaveTypeId, leaveRequestId: id, markedByUserId: actor.id, note: "Approved leave" },
        update: { status: "LEAVE", leaveTypeId: staffLeaveTypeId, leaveRequestId: id, markedByUserId: actor.id },
      });
      attendanceMarked += 1;
    }
    const updated = await tx.leaveRequest.findUnique({ where: { id }, include });
    return { ...shape(updated), attendanceMarked };
  });
};

// Cancelling:
//  - your own request while it is pending;
//  - your own approved staff leave before it starts (you're coming in after all);
//  - the office (leave approvers) can cancel any approved staff leave, with a reason — not their
//    own once it has started, and the Principal's only by the Super Admin.
// Cancelling an approved leave removes the Leave marks it put in the staff register (those days
// become unmarked for the office to fill in), unless a final payroll has locked them.
export const cancelLeave = async (actor: Actor, id: number, reasonRaw?: unknown) => {
  const leave = await prisma.leaveRequest.findUnique({ where: { id }, include: { staff: { select: { userId: true, user: { select: { role: true } } } } } });
  const own = !!leave && leave.requestedByUserId === actor.id;
  const isAdmin = can(actor.role, "leaves.manage");
  if (!leave || (!own && !isAdmin)) throw httpError(404, "Leave request not found");

  if (leave.status === "PENDING") {
    if (!own) throw httpError(409, "A pending request is approved or rejected, not cancelled");
    const { count } = await prisma.leaveRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: "CANCELLED" } });
    if (count === 0) throw httpError(409, "This request has just been decided");
    return { ...shape(await prisma.leaveRequest.findUnique({ where: { id }, include })), attendanceCleared: 0 };
  }
  if (leave.status !== "APPROVED") throw httpError(409, "Only a pending request or an approved leave can be cancelled");
  if (!leave.staffId) throw httpError(409, "An approved student leave can't be cancelled — correct the attendance instead");

  const reason = typeof reasonRaw === "string" ? reasonRaw.trim().slice(0, 300) : "";
  const notStarted = leave.fromDate.getTime() > todayUTC().getTime();
  if (!(own && notStarted)) {
    if (!isAdmin) throw httpError(403, "This leave has started — ask the office to cancel it");
    if (leave.staff?.userId === actor.id) throw httpError(403, "Your leave has started — someone else in the office has to cancel it");
    if (leave.staff?.user.role === "PRINCIPAL" && actor.role !== "SUPER_ADMIN") throw httpError(403, "The Principal's leave is cancelled by the Super Admin");
    if (reason.length < 3) throw httpError(400, "Give a reason for cancelling this leave");
  }

  const marks = await prisma.staffAttendance.findMany({ where: { leaveRequestId: id, status: "LEAVE" }, select: { id: true, date: true } });
  await assertMonthsOpen(marks.map((m) => iso(m.date)));
  const note = [leave.decisionNote, `Cancelled${reason ? `: ${reason}` : " by the staff member before it started"}`].filter(Boolean).join(" · ").slice(0, 600);
  await prisma.$transaction(async (tx: any) => {
    const { count } = await tx.leaveRequest.updateMany({ where: { id, status: "APPROVED" }, data: { status: "CANCELLED", decisionNote: note } });
    if (count === 0) throw httpError(409, "This leave has just changed — refresh and try again");
    if (marks.length) await tx.staffAttendance.deleteMany({ where: { id: { in: marks.map((m) => m.id) } } });
    await tx.feeAuditLog.create({
      data: { action: "CANCEL_APPROVED_LEAVE", entityType: "LeaveRequest", entityId: id, userId: actor.id, newValues: JSON.stringify({ reason: reason || null, daysCleared: marks.map((m) => iso(m.date)) }) },
    });
  });
  if (!own && leave.staff) {
    const staffUserId = leave.staff.userId;
    const role = leave.staff.user.role;
    notifyLater(async () => [
      {
        userId: staffUserId,
        type: "LEAVE",
        title: "Your leave was cancelled",
        body: `Your approved leave from ${iso(leave.fromDate)} to ${iso(leave.toDate)} was cancelled by the office${reason ? `: ${reason}` : ""}.`,
        link: role === "TEACHER" ? "/teacher/leave" : "/admin/my-leave",
        dedupeKey: `leave-cancel:${id}`,
      },
    ]);
  }
  return { ...shape(await prisma.leaveRequest.findUnique({ where: { id }, include })), attendanceCleared: marks.length };
};
