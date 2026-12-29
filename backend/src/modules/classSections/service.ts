import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";
import { byClassOrder } from "../sessions/rolloverService";

// Class lists default to the current session, so once next year's classes exist the
// dropdowns don't show every class twice. "all" returns every session (history screens).
const currentSessionFilter = async () => {
  const current = await prisma.academicSession.findFirst({ where: { isCurrent: true }, select: { id: true } });
  return current ? { sessionId: current.id } : {};
};

export const listClassSections = async (sessionId?: number | "all") => {
  const rows = await prisma.classSection.findMany({
    where: sessionId === "all" ? undefined : sessionId ? { sessionId } : await currentSessionFilter(),
    include: { classTeacher: { include: { user: true } }, _count: { select: { students: true } } },
    orderBy: [{ className: "asc" }, { section: "asc" }],
  });
  return rows.sort(byClassOrder);
};

// A teacher is class teacher of one class in a session (next year's classes are a new session).
const assertOneClassPerTeacher = async (staffId: number | null | undefined, sessionId: number, exceptId?: number) => {
  if (!staffId) return;
  const other = await prisma.classSection.findFirst({
    where: { classTeacherId: staffId, sessionId, ...(exceptId ? { id: { not: exceptId } } : {}) },
    include: { classTeacher: { include: { user: { select: { name: true } } } } },
  });
  if (other) {
    throw httpError(409, `${other.classTeacher?.user?.name ?? "This teacher"} is already the class teacher of ${other.className} ${other.section}. A teacher can be class teacher of one class only: remove them from ${other.className} ${other.section} first.`);
  }
};

export const createClassSection = async (data: {
  sessionId: number;
  className: string;
  section: string;
  classTeacherId?: number;
}) => {
  await assertOneClassPerTeacher(data.classTeacherId, data.sessionId);
  return prisma.classSection.create({ data });
};

export const updateClassSection = async (
  id: number,
  data: { className?: string; section?: string; classTeacherId?: number | null }
) => {
  if (data.classTeacherId) {
    const cs = await prisma.classSection.findUnique({ where: { id }, select: { sessionId: true, classTeacherId: true } });
    if (!cs) throw httpError(404, "Class section not found");
    if (cs.classTeacherId !== data.classTeacherId) await assertOneClassPerTeacher(data.classTeacherId, cs.sessionId, id);
  }
  return prisma.classSection.update({ where: { id }, data });
};

export const getClassSectionById = (id: number) => prisma.classSection.findUnique({ where: { id } });

// A teacher's own class section(s) — either classes they're the class teacher of
// (used for attendance/dashboard) OR classes where they're assigned to teach a
// subject (used for exams — a subject teacher isn't necessarily the class teacher).
export const listClassSectionsForTeacher = async (staffId: number) => {
  const rows = await prisma.classSection.findMany({
    where: {
      ...(await currentSessionFilter()),
      OR: [
        { classTeacherId: staffId },
        { subjects: { some: { teacherSubjects: { some: { staffId } } } } },
        { timetableSlots: { some: { staffId } } },
      ],
    },
    include: { _count: { select: { students: true } } },
    orderBy: [{ className: "asc" }, { section: "asc" }],
  });
  return rows.sort(byClassOrder);
};

export const isClassTeacherOfSection = async (staffId: number, classSectionId: number): Promise<boolean> => {
  const classSection = await getClassSectionById(classSectionId);
  return classSection?.classTeacherId === staffId;
};

export const isTeacherLinkedToClassSection = async (staffId: number, classSectionId: number): Promise<boolean> => {
  if (await isClassTeacherOfSection(staffId, classSectionId)) return true;
  const subjectLink = await prisma.subject.findFirst({
    where: { classSectionId, teacherSubjects: { some: { staffId } } },
  });
  if (subjectLink !== null) return true;

  const slotLink = await prisma.timetableSlot.findFirst({
    where: { classSectionId, staffId },
  });
  return slotLink !== null;
};

export const deleteClassSection = async (id: number) => {
  const studentCount = await prisma.student.count({ where: { classSectionId: id } });
  if (studentCount > 0) {
    throw new Error(`Cannot delete: ${studentCount} student(s) are currently enrolled in this class section.`);
  }

  const subjectCount = await prisma.subject.count({ where: { classSectionId: id } });
  if (subjectCount > 0) {
    throw new Error(`Cannot delete: ${subjectCount} subject(s) are configured for this class section.`);
  }

  const feeStructureCount = await prisma.feeStructure.count({ where: { classSectionId: id } });
  if (feeStructureCount > 0) {
    throw new Error(`Cannot delete: ${feeStructureCount} fee structure(s) are associated with this class section.`);
  }

  const timetableCount = await prisma.timetableSlot.count({ where: { classSectionId: id } });
  if (timetableCount > 0) {
    throw new Error(`Cannot delete: ${timetableCount} timetable slot(s) are scheduled for this class section.`);
  }

  return prisma.classSection.delete({ where: { id } });
};
