import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";
import { notifyLater } from "../notifications/service";
import { isMonth, monthRange } from "../payroll/calc";
import { loadStaffOff, parseDay, toDate, todayIso } from "../payroll/data";

// Daily substitution (record only, no extra pay): for every teacher away on a date, their
// timetable periods that day, who is free to cover each one, and who was picked.
// "Away" = marked Absent / Leave / On duty in staff attendance, or an approved leave covering
// the date; Half day and anyone else can be added by hand (?extra=staffId,…).
type Actor = { id: number };

const AWAY_STATUSES = ["ABSENT", "LEAVE", "DUTY"];
const STATUS_LABEL: Record<string, string> = { ABSENT: "Absent", LEAVE: "On leave", DUTY: "On school duty", HALF_DAY: "Half day" };
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const fmt = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay(); // 0 = Sunday

const currentSlots = (dayOfWeek: number) =>
  prisma.timetableSlot.findMany({
    where: { dayOfWeek, classSection: { session: { isCurrent: true } } },
    select: {
      id: true,
      periodNumber: true,
      classSectionId: true,
      staffId: true,
      room: true,
      classSection: { select: { className: true, section: true } },
      subject: { select: { name: true } },
    },
  });

export const getDay = async (dateRaw: unknown, extraRaw?: unknown) => {
  const date = parseDay(dateRaw ?? todayIso());
  const d = toDate(date);
  const dow = weekdayOf(date);
  const extra = typeof extraRaw === "string" && extraRaw ? extraRaw.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  const off = (await loadStaffOff(date, date)).get(date) ?? null;
  // No classes on a staff day off (Sunday, weekly-off Saturday, holiday) — nothing to cover.
  if (dow === 0 || off) return { date, weekday: WEEKDAY[dow], off: off ?? "Sunday", away: [], teachers: [], canAdd: [], periods: 0 };

  const { from, to } = monthRange(date.slice(0, 7));
  const [slots, marks, leaves, subs, monthSubs, teachersRaw] = await Promise.all([
    currentSlots(dow),
    prisma.staffAttendance.findMany({ where: { date: d }, select: { staffId: true, status: true, leaveType: { select: { code: true } } } }),
    prisma.leaveRequest.findMany({ where: { staffId: { not: null }, status: "APPROVED", fromDate: { lte: d }, toDate: { gte: d } }, select: { staffId: true, leaveType: { select: { code: true } } } }),
    prisma.substitution.findMany({ where: { date: d }, include: { substituteStaff: { select: { user: { select: { name: true } } } } } }),
    prisma.substitution.groupBy({ by: ["substituteStaffId"], where: { date: { gte: toDate(from), lte: toDate(to) } }, _count: { _all: true } }),
    prisma.staff.findMany({
      where: { isActive: true, OR: [{ leavingDate: null }, { leavingDate: { gte: d } }], AND: [{ OR: [{ joiningDate: null }, { joiningDate: { lte: d } }] }] },
      select: { id: true, staffCategory: true, user: { select: { name: true } }, subjects: { select: { subject: { select: { name: true, classSectionId: true } } } } },
    }),
  ]);

  // Who is away, and why.
  const away = new Map<number, string>();
  for (const m of marks) {
    if (AWAY_STATUSES.includes(m.status)) away.set(m.staffId, m.status === "LEAVE" && m.leaveType ? `On leave (${m.leaveType.code})` : STATUS_LABEL[m.status]);
  }
  for (const l of leaves) if (!away.has(l.staffId!) && !marks.some((m) => m.staffId === l.staffId && !AWAY_STATUSES.includes(m.status))) away.set(l.staffId!, `On leave${l.leaveType ? ` (${l.leaveType.code})` : ""}`);
  for (const id of extra) if (!away.has(id)) away.set(id, STATUS_LABEL[marks.find((m) => m.staffId === id)?.status ?? ""] ?? "Added by hand");

  const teachingIds = new Set(slots.map((s) => s.staffId).filter(Boolean) as number[]);
  const teachers = teachersRaw.filter((t) => teachingIds.has(t.id) || ["TEACHER", "COORDINATOR", "ACADEMIC_HEAD", "VICE_PRINCIPAL", "PRINCIPAL"].includes(t.staffCategory));
  const nameOf = new Map<number, string>(teachersRaw.map((t) => [t.id, t.user?.name ?? "—"]));
  const coveredThisMonth = new Map<number, number>(monthSubs.map((m) => [m.substituteStaffId, m._count._all]));
  const periodsToday = new Map<number, number>();
  for (const s of slots) if (s.staffId) periodsToday.set(s.staffId, (periodsToday.get(s.staffId) ?? 0) + 1);
  for (const s of subs) periodsToday.set(s.substituteStaffId, (periodsToday.get(s.substituteStaffId) ?? 0) + 1);
  const busy = new Set<string>(); // "staffId:period"
  for (const s of slots) if (s.staffId && !away.has(s.staffId)) busy.add(`${s.staffId}:${s.periodNumber}`);
  for (const s of subs) busy.add(`${s.substituteStaffId}:${s.periodNumber}`);
  const subBySlot = new Map<number, (typeof subs)[number]>(subs.filter((s) => s.timetableSlotId !== null).map((s) => [s.timetableSlotId!, s]));

  const awayList = [...away.entries()]
    .map(([staffId, reason]) => {
      const mine = slots.filter((s) => s.staffId === staffId).sort((a, b) => a.periodNumber - b.periodNumber);
      return {
        staffId,
        name: nameOf.get(staffId) ?? "—",
        reason,
        periods: mine.map((slot) => {
          const subject = slot.subject?.name ?? null;
          const free = teachers
            .filter((t) => t.id !== staffId && !away.has(t.id) && !busy.has(`${t.id}:${slot.periodNumber}`))
            .map((t) => {
              const sameClass = t.subjects.some((x) => x.subject.classSectionId === slot.classSectionId);
              const sameSubject = !!subject && t.subjects.some((x) => x.subject.name.toLowerCase() === subject.toLowerCase());
              return {
                staffId: t.id,
                name: t.user?.name ?? "—",
                sameClass,
                sameSubject,
                coveredThisMonth: coveredThisMonth.get(t.id) ?? 0,
                periodsToday: periodsToday.get(t.id) ?? 0,
              };
            })
            .sort(
              (a, b) =>
                Number(b.sameClass) - Number(a.sameClass) ||
                Number(b.sameSubject) - Number(a.sameSubject) ||
                a.coveredThisMonth - b.coveredThisMonth ||
                a.periodsToday - b.periodsToday ||
                a.name.localeCompare(b.name)
            );
          const sub = subBySlot.get(slot.id);
          return {
            slotId: slot.id,
            periodNumber: slot.periodNumber,
            className: `${slot.classSection.className} - ${slot.classSection.section}`,
            subject,
            room: slot.room,
            substitute: sub ? { id: sub.id, staffId: sub.substituteStaffId, name: sub.substituteStaff.user?.name ?? "—", note: sub.note } : null,
            free,
          };
        }),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    date,
    weekday: WEEKDAY[dow],
    off,
    periods: slots.reduce((m, s) => Math.max(m, s.periodNumber), 0),
    away: awayList,
    teachers: teachers.filter((t) => !away.has(t.id)).map((t) => ({ staffId: t.id, name: t.user?.name ?? "—" })).sort((a, b) => a.name.localeCompare(b.name)),
    canAdd: teachers.filter((t) => !away.has(t.id) && periodsToday.has(t.id)).map((t) => ({ staffId: t.id, name: t.user?.name ?? "—" })).sort((a, b) => a.name.localeCompare(b.name)),
  };
};

export const assign = async (actor: Actor, body: any) => {
  const date = parseDay(body?.date);
  const slotId = Number(body?.slotId);
  if (!Number.isInteger(slotId) || slotId <= 0) throw httpError(400, "Choose the period");
  const slot = await prisma.timetableSlot.findUnique({
    where: { id: slotId },
    select: { id: true, dayOfWeek: true, periodNumber: true, staffId: true, classSection: { select: { className: true, section: true, session: { select: { isCurrent: true } } } }, subject: { select: { name: true } } },
  });
  if (!slot || !slot.classSection.session.isCurrent) throw httpError(404, "Period not found in the current timetable");
  if (slot.dayOfWeek !== weekdayOf(date)) throw httpError(400, "That period isn't on this day of the week");
  if (!slot.staffId) throw httpError(400, "That period has no teacher to cover");
  const d = toDate(date);
  const dayOff = (await loadStaffOff(date, date)).get(date);
  if (dayOff && body.substituteStaffId !== null && body.substituteStaffId !== "") throw httpError(400, `${fmt(date)} is a day off (${dayOff})`);

  if (body.substituteStaffId === null || body.substituteStaffId === "") {
    await prisma.substitution.deleteMany({ where: { date: d, timetableSlotId: slotId } });
    return { cleared: true };
  }
  const subId = Number(body.substituteStaffId);
  if (subId === slot.staffId) throw httpError(400, "A teacher can't cover their own period");
  const sub = await prisma.staff.findUnique({ where: { id: subId }, select: { id: true, isActive: true, userId: true, user: { select: { name: true } } } });
  if (!sub || !sub.isActive) throw httpError(400, "Choose an active staff member");
  const [ownClash, subClash, mark, onLeave] = await Promise.all([
    prisma.timetableSlot.findFirst({ where: { staffId: subId, dayOfWeek: slot.dayOfWeek, periodNumber: slot.periodNumber, classSection: { session: { isCurrent: true } } }, select: { id: true } }),
    prisma.substitution.findFirst({ where: { date: d, substituteStaffId: subId, periodNumber: slot.periodNumber, OR: [{ timetableSlotId: null }, { timetableSlotId: { not: slotId } }] }, select: { id: true } }),
    prisma.staffAttendance.findUnique({ where: { staffId_date: { staffId: subId, date: d } }, select: { status: true } }),
    prisma.leaveRequest.findFirst({ where: { staffId: subId, status: "APPROVED", fromDate: { lte: d }, toDate: { gte: d } }, select: { id: true } }),
  ]);
  if (ownClash) throw httpError(409, `${sub.user?.name ?? "They"} has their own class in period ${slot.periodNumber}`);
  if (subClash) throw httpError(409, `${sub.user?.name ?? "They"} is already covering another class in period ${slot.periodNumber}`);
  if (mark && AWAY_STATUSES.includes(mark.status)) throw httpError(409, `${sub.user?.name ?? "They"} is marked ${STATUS_LABEL[mark.status].toLowerCase()} on this day`);
  if (onLeave && !(mark && !AWAY_STATUSES.includes(mark.status))) throw httpError(409, `${sub.user?.name ?? "They"} has approved leave on this day`);

  const note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 200) : null;
  const cls = `${slot.classSection.className} - ${slot.classSection.section}`;
  // A copy of the period, class and subject, so the record survives later timetable changes.
  const snapshot = { periodNumber: slot.periodNumber, classLabel: cls, subjectName: slot.subject?.name ?? null };
  const row = await prisma.substitution.upsert({
    where: { date_timetableSlotId: { date: d, timetableSlotId: slotId } },
    create: { date: d, timetableSlotId: slotId, absentStaffId: slot.staffId, substituteStaffId: subId, note, createdByUserId: actor.id, ...snapshot },
    update: { absentStaffId: slot.staffId, substituteStaffId: subId, note, createdByUserId: actor.id, ...snapshot },
  });
  // Only tell the teacher about cover that's still ahead (entering past records sends nothing).
  if (date >= todayIso())
    notifyLater(async () => [
    {
      userId: sub.userId,
      type: "SUBSTITUTION",
      title: `Cover period ${slot.periodNumber}, ${cls}`,
      body: `${fmt(date)}: please take period ${slot.periodNumber} in ${cls}${slot.subject ? ` (${slot.subject.name})` : ""}.${note ? ` Note: ${note}` : ""}`,
      link: "/teacher/timetable",
      dedupeKey: `sub:${row.id}:${subId}`,
    },
  ]);
  return { id: row.id };
};

// A teacher's own cover periods from today for the next week.
export const mine = async (actor: Actor) => {
  const staff = await prisma.staff.findUnique({ where: { userId: actor.id }, select: { id: true } });
  if (!staff) return [];
  const from = toDate(todayIso());
  const to = new Date(from.getTime() + 7 * 86_400_000);
  const rows = await prisma.substitution.findMany({
    where: { substituteStaffId: staff.id, date: { gte: from, lte: to } },
    include: { timetableSlot: { select: { room: true } }, absentStaff: { select: { user: { select: { name: true } } } } },
    orderBy: [{ date: "asc" }],
  });
  return rows
    .map((r) => ({
      id: r.id,
      date: r.date.toISOString().slice(0, 10),
      periodNumber: r.periodNumber,
      className: r.classLabel,
      subject: r.subjectName,
      room: r.timetableSlot?.room ?? null,
      forTeacher: r.absentStaff.user?.name ?? "—",
      note: r.note,
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.periodNumber - b.periodNumber);
};

// Month report: periods each teacher covered and periods covered for them.
export const report = async (monthRaw: unknown) => {
  const month = isMonth(monthRaw) ? monthRaw : todayIso().slice(0, 7);
  const { from, to } = monthRange(month);
  const rows = await prisma.substitution.findMany({
    where: { date: { gte: toDate(from), lte: toDate(to) } },
    select: { substituteStaffId: true, absentStaffId: true, substituteStaff: { select: { user: { select: { name: true } } } }, absentStaff: { select: { user: { select: { name: true } } } } },
  });
  const byId = new Map<number, { staffId: number; name: string; covered: number; coveredFor: number }>();
  const bump = (id: number, name: string, key: "covered" | "coveredFor") => {
    const r = byId.get(id) ?? { staffId: id, name, covered: 0, coveredFor: 0 };
    r[key] += 1;
    byId.set(id, r);
  };
  for (const r of rows) {
    bump(r.substituteStaffId, r.substituteStaff.user?.name ?? "—", "covered");
    bump(r.absentStaffId, r.absentStaff.user?.name ?? "—", "coveredFor");
  }
  return { month, total: rows.length, teachers: [...byId.values()].sort((a, b) => b.covered - a.covered || a.name.localeCompare(b.name)) };
};
