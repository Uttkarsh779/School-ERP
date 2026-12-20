import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";
import { DAY_STATUSES, daysOfMonth, isMonth, monthRange, type DayStatus, type MonthWalk } from "../payroll/calc";
import { assertMonthsOpen, iso, loadLeaveTypes, loadStaffOff, loadYear, parseDay, staffOnDate, toDate, todayIso, walkYear } from "../payroll/data";

// Staff attendance, entered by the office from the paper register (no phone check-in).
// One row per person per day; a finalized payroll month is locked.
type Actor = { id: number };

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const STATUS_CODE: Record<DayStatus, string> = { PRESENT: "P", LATE: "L", HALF_DAY: "HD", ABSENT: "A", LEAVE: "LV", DUTY: "D" };

const shapeRecord = (r: any) =>
  r && {
    status: r.status,
    leaveTypeId: r.leaveTypeId,
    leaveType: r.leaveType ? { id: r.leaveType.id, code: r.leaveType.code, name: r.leaveType.name } : null,
    inTime: r.inTime,
    outTime: r.outTime,
    lateFine: r.lateFine,
    note: r.note,
    leaveRequestId: r.leaveRequestId,
  };

// ---------------------------------------------------------------------------
// Daily register
// ---------------------------------------------------------------------------

export const getDay = async (dateRaw: unknown) => {
  const date = parseDay(dateRaw ?? todayIso());
  const d = toDate(date);
  const [staff, records, leaves, off, run] = await Promise.all([
    staffOnDate(date),
    prisma.staffAttendance.findMany({ where: { date: d }, include: { leaveType: true } }),
    prisma.leaveRequest.findMany({
      where: { staffId: { not: null }, status: "APPROVED", fromDate: { lte: d }, toDate: { gte: d } },
      select: { id: true, staffId: true, reason: true, leaveType: { select: { id: true, code: true, name: true } } },
    }),
    loadStaffOff(date, date),
    prisma.payrollRun.findUnique({ where: { month: date.slice(0, 7) }, select: { status: true } }),
  ]);
  const byStaff = new Map(records.map((r) => [r.staffId, r]));
  const leaveByStaff = new Map<number, (typeof leaves)[number]>(leaves.map((l) => [l.staffId!, l]));
  return {
    date,
    off: off.get(date) ?? null,
    locked: run?.status === "FINALIZED",
    staff: staff.map((s) => ({
      id: s.id,
      name: s.user?.name ?? "—",
      employeeCode: s.employeeCode,
      category: s.staffCategory,
      record: shapeRecord(byStaff.get(s.id)) ?? null,
      approvedLeave: leaveByStaff.get(s.id) ? { id: leaveByStaff.get(s.id)!.id, reason: leaveByStaff.get(s.id)!.reason, leaveType: leaveByStaff.get(s.id)!.leaveType } : null,
    })),
  };
};

const parseEntry = (raw: any, typeIds: Set<number>) => {
  const staffId = Number(raw?.staffId);
  if (!Number.isInteger(staffId) || staffId <= 0) throw httpError(400, "Each entry needs a staff member");
  if (raw.status === null || raw.status === "") return { staffId, clear: true as const };
  if (!DAY_STATUSES.includes(raw.status)) throw httpError(400, `Unknown status "${raw.status}"`);
  const status = raw.status as DayStatus;
  const time = (v: unknown, label: string) => {
    if (v === undefined || v === null || v === "") return null;
    if (typeof v !== "string" || !TIME_RE.test(v)) throw httpError(400, `${label} must be a time like 07:45`);
    return v;
  };
  let leaveTypeId: number | null = null;
  if (status === "LEAVE") {
    leaveTypeId = Number(raw.leaveTypeId);
    if (!typeIds.has(leaveTypeId)) throw httpError(400, "Choose the leave type (CL, LWP …) for each person on leave");
  }
  const note = typeof raw.note === "string" && raw.note.trim() ? raw.note.trim().slice(0, 200) : null;
  return {
    staffId,
    clear: false as const,
    data: {
      status,
      leaveTypeId,
      inTime: time(raw.inTime, "In time"),
      outTime: time(raw.outTime, "Out time"),
      lateFine: status === "LATE" && raw.lateFine === true,
      note,
    },
  };
};

export const saveDay = async (actor: Actor, body: any) => {
  const date = parseDay(body?.date);
  if (date > todayIso()) throw httpError(400, "Attendance can't be marked for a future date");
  if (!Array.isArray(body?.entries) || body.entries.length === 0) throw httpError(400, "Nothing to save");
  if (body.entries.length > 500) throw httpError(400, "Too many entries");
  await assertMonthsOpen([date]);
  const types = await loadLeaveTypes();
  const entries = body.entries.map((e: any) => parseEntry(e, new Set(types.map((t) => t.id))));
  const onBooks = new Set((await staffOnDate(date)).map((s) => s.id));
  for (const e of entries) if (!onBooks.has(e.staffId)) throw httpError(400, "One of the people wasn't on the staff on that date");

  const d = toDate(date);
  let saved = 0;
  let cleared = 0;
  await prisma.$transaction(async (tx) => {
    for (const e of entries) {
      if (e.clear) {
        cleared += (await tx.staffAttendance.deleteMany({ where: { staffId: e.staffId, date: d } })).count;
        continue;
      }
      await tx.staffAttendance.upsert({
        where: { staffId_date: { staffId: e.staffId, date: d } },
        create: { staffId: e.staffId, date: d, ...e.data, source: "OFFICE", markedByUserId: actor.id },
        update: { ...e.data, markedByUserId: actor.id },
      });
      saved += 1;
    }
  });
  return { date, saved, cleared };
};

// ---------------------------------------------------------------------------
// Monthly register and summaries
// ---------------------------------------------------------------------------

const summaryOf = (w: MonthWalk) => ({
  workingDays: w.workingDays,
  offDays: w.offDays,
  present: w.present,
  late: w.late,
  halfDay: w.halfDay,
  absent: w.absent,
  duty: w.duty,
  unmarked: w.unmarked,
  notEmployedDays: w.notEmployedDays,
  leave: w.leave,
  lateToLeave: w.lateToLeave,
  lateUnpaid: w.lateUnpaid,
  lateFines: w.lateFines,
  unpaidDays: w.unpaidDays,
});

const balancesOf = (types: Awaited<ReturnType<typeof loadLeaveTypes>>, used: Record<number, number>) =>
  types
    .filter((t) => t.isActive && t.daysPerYear !== null)
    .map((t) => ({ id: t.id, code: t.code, name: t.name, quota: t.daysPerYear!, used: used[t.id] ?? 0, left: Math.max(0, t.daysPerYear! - (used[t.id] ?? 0)) }));

export const getMonth = async (monthRaw: unknown) => {
  if (!isMonth(monthRaw)) throw httpError(400, "Month must look like 2026-11");
  const month = monthRaw;
  const { from, to, days } = monthRange(month);
  // On the books at the end of the month, plus anyone who left during it.
  const [staff, leftDuring, run] = await Promise.all([
    staffOnDate(to),
    prisma.staff.findMany({
      where: { leavingDate: { gte: toDate(from), lt: toDate(to) } },
      select: { id: true, staffCategory: true, employeeCode: true, joiningDate: true, leavingDate: true, photoUrl: true, userId: true, user: { select: { name: true } } },
    }),
    prisma.payrollRun.findUnique({ where: { month }, select: { status: true } }),
  ]);
  const all = [...staff, ...leftDuring.filter((l) => !staff.some((s) => s.id === l.id))].sort((a, b) => (a.user?.name ?? "").localeCompare(b.user?.name ?? ""));
  const ctx = await loadYear(all.map((s) => s.id), month);

  return {
    month,
    locked: run?.status === "FINALIZED",
    days: days.map((d) => ({ date: d, off: ctx.off.get(d) ?? null })),
    staff: all.map((s) => {
      const { walk: w } = walkYear(ctx, s);
      const marks: Record<string, string> = {};
      for (const r of ctx.byStaff.get(s.id) ?? []) {
        const d = iso(r.date);
        if (d.startsWith(month)) marks[d] = r.status === "LEAVE" && r.leaveType ? r.leaveType.code : STATUS_CODE[r.status as DayStatus] ?? r.status;
      }
      return {
        id: s.id,
        name: s.user?.name ?? "—",
        employeeCode: s.employeeCode,
        category: s.staffCategory,
        joiningDate: s.joiningDate ? iso(s.joiningDate) : null,
        leavingDate: s.leavingDate ? iso(s.leavingDate) : null,
        marks,
        summary: summaryOf(w),
        balances: balancesOf(ctx.types, w.used),
      };
    }),
  };
};

// One person's month (their own, or any for the office) with leave balances.
export const getPersonMonth = async (staffId: number, monthRaw: unknown) => {
  const month = isMonth(monthRaw) ? monthRaw : todayIso().slice(0, 7);
  const [staff, ctx] = await Promise.all([
    prisma.staff.findUnique({ where: { id: staffId }, select: { id: true, joiningDate: true, leavingDate: true, user: { select: { name: true } } } }),
    loadYear([staffId], month),
  ]);
  if (!staff) throw httpError(404, "Staff member not found");
  const { walk: w } = walkYear(ctx, staff);
  const byDate = new Map<string, any>((ctx.byStaff.get(staffId) ?? []).map((r) => [iso(r.date), r]));
  return {
    month,
    staffId,
    name: staff.user?.name ?? "—",
    leaveYearFrom: ctx.yearStart,
    days: daysOfMonth(month).map((d) => ({ date: d, off: ctx.off.get(d) ?? null, record: shapeRecord(byDate.get(d)) ?? null })),
    summary: summaryOf(w),
    balances: balancesOf(ctx.types, w.used),
  };
};

export const getMyMonth = async (actor: Actor, month: unknown) => {
  const staff = await prisma.staff.findUnique({ where: { userId: actor.id }, select: { id: true } });
  if (!staff) throw httpError(404, "Your login isn't linked to a staff record");
  return getPersonMonth(staff.id, month);
};

// Leave left for a person as of today (used by the leave form).
export const getBalances = async (staffId: number) => {
  const month = todayIso().slice(0, 7);
  const p = await getPersonMonth(staffId, month);
  return p.balances;
};

export const listLeaveTypes = async () => (await loadLeaveTypes(true)).map((t) => ({ id: t.id, code: t.code, name: t.name, daysPerYear: t.daysPerYear, isPaid: t.isPaid, maxAtOnce: t.maxAtOnce }));
