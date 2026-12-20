import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";
import { addMonths, monthRange, staffOffDays, walkMonth, type AttRec, type DayStatus, type LeaveTypeInfo, type MonthWalk, type Rules } from "./calc";

// Loading what the payroll arithmetic needs: the Super Admin's rules, staff days off, the
// leave year, and how much leave each person has already used. Shared by staff attendance,
// leave approval, payroll and substitution.

export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
export const todayIso = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

export const parseDay = (v: unknown, label = "Date") => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) {
    throw httpError(400, `${label} must be a date (YYYY-MM-DD)`);
  }
  return v;
};

// One read normally (an upsert costs several round trips to the hosted database).
export const getPayrollSetting = async () =>
  (await prisma.payrollSetting.findUnique({ where: { id: 1 } })) ?? prisma.payrollSetting.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });

const toRules = (s: Awaited<ReturnType<typeof getPayrollSetting>>): Rules => ({
  payDayBasis: (["MONTH_DAYS", "THIRTY", "WORKING_DAYS"].includes(s.payDayBasis) ? s.payDayBasis : "MONTH_DAYS") as Rules["payDayBasis"],
  latesPerDay: s.latesPerDay,
  lateLeaveTypeId: s.lateLeaveTypeId,
  lateFineAmount: Number(s.lateFineAmount),
  unmarkedAs: s.unmarkedAs === "ABSENT" ? "ABSENT" : "PRESENT",
});

export const loadLeaveTypes = async (activeOnly = false): Promise<Array<LeaveTypeInfo & { maxAtOnce: number | null; isActive: boolean; order: number }>> => {
  const rows = await prisma.staffLeaveType.findMany({ where: activeOnly ? { isActive: true } : {}, orderBy: [{ order: "asc" }, { id: "asc" }] });
  return rows.map((t) => ({
    id: t.id,
    code: t.code,
    name: t.name,
    daysPerYear: t.daysPerYear === null ? null : Number(t.daysPerYear),
    isPaid: t.isPaid,
    maxAtOnce: t.maxAtOnce,
    isActive: t.isActive,
    order: t.order,
  }));
};

// Staff days off (weekly offs from the payroll settings + holidays for everyone or staff).
export const loadStaffOff = async (from: string, to: string) => {
  const [s, holidays] = await Promise.all([
    getPayrollSetting(),
    prisma.calendarEvent.findMany({ where: { kind: "HOLIDAY", audience: { in: ["ALL", "STAFF"] }, startDate: { lte: toDate(to) }, endDate: { gte: toDate(from) } } }),
  ]);
  return staffOffDays(
    from,
    to,
    { sundayOff: s.staffSundayOff, offSaturdays: s.staffOffSaturdays },
    holidays.map((h) => ({ startDate: iso(h.startDate), endDate: iso(h.endDate), title: h.title }))
  );
};

// Leave year = the academic session the date falls in (else April–March).
export const leaveYearStart = async (dateIso: string) => {
  const d = toDate(dateIso);
  const session = await prisma.academicSession.findFirst({ where: { startDate: { lte: d }, endDate: { gte: d } }, orderBy: { startDate: "desc" } });
  if (session) return iso(session.startDate).slice(0, 7);
  const [y, m] = dateIso.split("-").map(Number);
  return `${m >= 4 ? y : y - 1}-04`;
};

export const toAttRec = (r: { date: Date; status: string; leaveTypeId: number | null; lateFine: boolean }): AttRec => ({
  date: iso(r.date),
  status: r.status as DayStatus,
  leaveTypeId: r.leaveTypeId,
  lateFine: r.lateFine,
});

export interface StaffLite {
  id: number;
  joiningDate: Date | null;
  leavingDate: Date | null;
}

// A finalized payroll month can't have its attendance changed (reopen the payroll first).
export const assertMonthsOpen = async (dates: string[]) => {
  const months = [...new Set(dates.map((d) => d.slice(0, 7)))];
  if (!months.length) return;
  const locked = await prisma.payrollRun.findFirst({ where: { month: { in: months }, status: "FINALIZED" }, select: { month: true } });
  if (locked) throw httpError(409, `Payroll for ${locked.month} is final, so its attendance is locked. The Super Admin can reopen that payroll first.`);
};

// Staff on the books on a date (joined, not yet left).
export const staffOnDate = (dateIso: string) => {
  const d = toDate(dateIso);
  return prisma.staff.findMany({
    where: {
      AND: [
        { OR: [{ joiningDate: null }, { joiningDate: { lte: d } }] },
        { OR: [{ leavingDate: null, isActive: true }, { leavingDate: { gte: d } }] },
      ],
    },
    select: {
      id: true,
      staffCategory: true,
      employeeCode: true,
      joiningDate: true,
      leavingDate: true,
      photoUrl: true,
      userId: true,
      user: { select: { name: true } },
    },
    orderBy: { user: { name: "asc" } },
  });
};

// ---------------------------------------------------------------------------
// Everything for a leave year up to the end of `month`, in two round trips: rules, leave
// types, staff days off and the attendance of the given people. walkYear() then works out the
// earlier months (leave used) and the month itself in memory.
// ---------------------------------------------------------------------------

export const loadYear = async (staffIds: number[], month: string) => {
  const yearStart = await leaveYearStart(`${month}-01`);
  const from = `${yearStart < month ? yearStart : month}-01`;
  const { to } = monthRange(month);
  const [setting, typeRows, holidays, records] = await Promise.all([
    getPayrollSetting(),
    loadLeaveTypes(),
    prisma.calendarEvent.findMany({ where: { kind: "HOLIDAY", audience: { in: ["ALL", "STAFF"] }, startDate: { lte: toDate(to) }, endDate: { gte: toDate(from) } } }),
    staffIds.length
      ? prisma.staffAttendance.findMany({
          where: { staffId: { in: staffIds }, date: { gte: toDate(from), lte: toDate(to) } },
          include: { leaveType: { select: { id: true, code: true, name: true } } },
          orderBy: { date: "asc" },
        })
      : Promise.resolve([]),
  ]);
  const off = staffOffDays(
    from,
    to,
    { sundayOff: setting.staffSundayOff, offSaturdays: setting.staffOffSaturdays },
    holidays.map((h) => ({ startDate: iso(h.startDate), endDate: iso(h.endDate), title: h.title }))
  );
  const byStaff = new Map<number, typeof records>();
  for (const r of records) {
    const list = byStaff.get(r.staffId) ?? [];
    list.push(r);
    byStaff.set(r.staffId, list);
  }
  return { month, yearStart, setting, rules: toRules(setting), types: typeRows, off, byStaff };
};

export type YearCtx = Awaited<ReturnType<typeof loadYear>>;

// Leave used before `month` (from the start of the leave year) and the walk of `month` itself.
export const walkYear = (ctx: YearCtx, staff: StaffLite): { before: Record<number, number>; walk: MonthWalk } => {
  const recs = (ctx.byStaff.get(staff.id) ?? []).map(toAttRec);
  const joiningDate = staff.joiningDate ? iso(staff.joiningDate) : null;
  const leavingDate = staff.leavingDate ? iso(staff.leavingDate) : null;
  let used: Record<number, number> = {};
  for (let m = ctx.yearStart; m < ctx.month; m = addMonths(m, 1)) {
    used = walkMonth({ month: m, off: ctx.off, joiningDate, leavingDate, records: recs.filter((r) => r.date.startsWith(m)), types: ctx.types, rules: ctx.rules, usedBefore: used }).used;
  }
  const walk = walkMonth({ month: ctx.month, off: ctx.off, joiningDate, leavingDate, records: recs.filter((r) => r.date.startsWith(ctx.month)), types: ctx.types, rules: ctx.rules, usedBefore: used });
  return { before: used, walk };
};
