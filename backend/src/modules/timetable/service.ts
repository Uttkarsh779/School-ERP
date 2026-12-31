import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";

// Today in India as a date-only value (substitution dates are stored as UTC midnight).
const todayDate = () => new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())}T00:00:00.000Z`);

const withDetails = {
  include: { subject: true, staff: { include: { user: true } } },
} as const;

const ensureCalendarSetting = async () =>
  (await prisma.calendarSetting.findUnique({ where: { id: 1 } })) ?? prisma.calendarSetting.create({ data: { id: 1 } });

export const getTimetableSettings = async () => {
  const s = await ensureCalendarSetting();
  return { periodsPerDay: s.periodsPerDay };
};

export const updateTimetableSettings = async (rawPeriods: unknown) => {
  const n = Number(rawPeriods);
  if (!Number.isInteger(n) || n < 1 || n > 16) {
    throw httpError(400, "Periods per day must be a whole number between 1 and 16");
  }
  const conflict = await prisma.timetableSlot.findFirst({
    where: {
      periodNumber: { gt: n },
      classSection: { session: { isCurrent: true } },
      OR: [{ staffId: { not: null } }, { subjectId: { not: null } }],
    },
    orderBy: { periodNumber: "desc" },
    select: {
      periodNumber: true,
      classSection: { select: { className: true, section: true } },
    },
  });
  if (conflict) {
    throw httpError(
      409,
      `Cannot reduce periods per day to ${n}: Period ${conflict.periodNumber} is already assigned in ${conflict.classSection.className} - ${conflict.classSection.section}. Clear those timetable slots first.`
    );
  }
  await ensureCalendarSetting();
  const s = await prisma.calendarSetting.update({ where: { id: 1 }, data: { periodsPerDay: n } });
  // Remove empty cleared slots beyond the new period count so they don't linger.
  await prisma.timetableSlot.deleteMany({
    where: {
      periodNumber: { gt: n },
      classSection: { session: { isCurrent: true } },
      staffId: null,
      subjectId: null,
    },
  });
  return { periodsPerDay: s.periodsPerDay };
};

export const listTimetableForClass = (classSectionId: number) =>
  prisma.timetableSlot.findMany({
    where: { classSectionId },
    orderBy: [{ dayOfWeek: "asc" }, { periodNumber: "asc" }],
    ...withDetails,
  });

export const listTimetableForStaff = (staffId: number) =>
  prisma.timetableSlot.findMany({
    where: { staffId },
    orderBy: [{ dayOfWeek: "asc" }, { periodNumber: "asc" }],
    include: { subject: true, classSection: true },
  });

// Every period of the current session (all classes), for printing all class or all teacher
// timetables at once.
export const listTimetableForCurrentSession = () =>
  prisma.timetableSlot.findMany({
    where: { classSection: { session: { isCurrent: true } } },
    orderBy: [{ dayOfWeek: "asc" }, { periodNumber: "asc" }],
    select: {
      id: true, classSectionId: true, dayOfWeek: true, periodNumber: true, subjectId: true, staffId: true, room: true,
      subject: { select: { id: true, name: true } },
      classSection: { select: { id: true, className: true, section: true } },
      staff: { select: { id: true, user: { select: { name: true } } } },
    },
  });

export const upsertTimetableSlot = async (data: {
  classSectionId: number;
  dayOfWeek: number;
  periodNumber: number;
  subjectId?: number | null;
  staffId?: number | null;
  room?: string | null;
}) => {
  // 1. Teacher Conflict Validation: Prevent assigning the same teacher to two different classes in the same period slot
  if (data.staffId) {
    const existingTeacherConflict = await prisma.timetableSlot.findFirst({
      where: {
        staffId: data.staffId,
        dayOfWeek: data.dayOfWeek,
        periodNumber: data.periodNumber,
        NOT: {
          classSectionId: data.classSectionId,
        },
      },
      include: {
        classSection: true,
        staff: { include: { user: true } },
      },
    });

    if (existingTeacherConflict) {
      const teacherName = existingTeacherConflict.staff?.user?.name || "Selected teacher";
      const conflictClass = `${existingTeacherConflict.classSection?.className} - ${existingTeacherConflict.classSection?.section}`;
      const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      const dayName = days[data.dayOfWeek] || `Day ${data.dayOfWeek}`;

      throw new Error(
        `Teacher Conflict: ${teacherName} is already teaching Period ${data.periodNumber} in ${conflictClass} on ${dayName}.`
      );
    }
  }

  // 2. Room Conflict Validation: Prevent assigning the same classroom to two different classes in the same period slot
  if (data.room && data.room.trim().length > 0) {
    const roomConflict = await prisma.timetableSlot.findFirst({
      where: {
        room: data.room.trim(),
        dayOfWeek: data.dayOfWeek,
        periodNumber: data.periodNumber,
        NOT: {
          classSectionId: data.classSectionId,
        },
      },
      include: {
        classSection: true,
      },
    });

    if (roomConflict) {
      const conflictClass = `${roomConflict.classSection?.className} - ${roomConflict.classSection?.section}`;
      const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      const dayName = days[data.dayOfWeek] || `Day ${data.dayOfWeek}`;

      throw new Error(
        `Room Conflict: Room "${data.room}" is already assigned to ${conflictClass} for Period ${data.periodNumber} on ${dayName}.`
      );
    }
  }

  const key = { classSectionId: data.classSectionId, dayOfWeek: data.dayOfWeek, periodNumber: data.periodNumber };
  const before = await prisma.timetableSlot.findUnique({ where: { classSectionId_dayOfWeek_periodNumber: key }, select: { id: true, staffId: true } });
  const slot = await prisma.timetableSlot.upsert({
    where: { classSectionId_dayOfWeek_periodNumber: key },
    create: data,
    update: { subjectId: data.subjectId, staffId: data.staffId, room: data.room },
    ...withDetails,
  });
  // Daily substitution: past cover stays as recorded. Cover arranged from today on was for the
  // old teacher — if the teacher changed it no longer applies; otherwise keep its subject current.
  if (before) {
    const upcoming = { timetableSlotId: before.id, date: { gte: todayDate() } };
    if (before.staffId !== slot.staffId) await prisma.substitution.deleteMany({ where: upcoming });
    else await prisma.substitution.updateMany({ where: upcoming, data: { subjectName: slot.subject?.name ?? null } });
  }
  return slot;
};

// Deleting a period keeps past substitution records (they hold their own copy of the period and
// class) and drops cover arranged for it from today on.
export const deleteTimetableSlot = async (id: number) => {
  await prisma.substitution.deleteMany({ where: { timetableSlotId: id, date: { gte: todayDate() } } });
  return prisma.timetableSlot.delete({ where: { id } });
};

/**
 * Copies every configured period from `sourceDay` to each `targetDays` for `classSectionId`,
 * preserving teacher and room conflict checks per period. Conflicting periods are skipped
 * and returned so the rest of the day still copies cleanly.
 */
export const copyTimetableDay = async (data: {
  classSectionId: number;
  sourceDay: number;
  targetDays: number[];
}) => {
  const sourceSlots = await prisma.timetableSlot.findMany({
    where: {
      classSectionId: data.classSectionId,
      dayOfWeek: data.sourceDay,
      OR: [{ subjectId: { not: null } }, { staffId: { not: null } }, { room: { not: null } }],
    },
    orderBy: { periodNumber: "asc" },
  });

  if (sourceSlots.length === 0) {
    throw new Error("No periods found on the selected source day to copy.");
  }

  const targetDays = [...new Set(data.targetDays)].filter((d) => d >= 1 && d <= 6 && d !== data.sourceDay);
  if (targetDays.length === 0) {
    throw new Error("Choose at least one target day different from the source day.");
  }

  let copiedCount = 0;
  const conflicts: string[] = [];

  for (const targetDay of targetDays) {
    for (const s of sourceSlots) {
      try {
        await upsertTimetableSlot({
          classSectionId: data.classSectionId,
          dayOfWeek: targetDay,
          periodNumber: s.periodNumber,
          subjectId: s.subjectId,
          staffId: s.staffId,
          room: s.room,
        });
        copiedCount++;
      } catch (err: any) {
        conflicts.push(err?.message || `Conflict on day ${targetDay}, period ${s.periodNumber}`);
      }
    }
  }

  return { copiedCount, skippedCount: conflicts.length, conflicts };
};
