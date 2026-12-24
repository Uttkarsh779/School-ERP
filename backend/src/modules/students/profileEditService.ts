import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";
import { Gender, StudentCategory } from "../../generated/prisma/enums";
import { findStaffByUserId } from "../staff/service";
import { updateStudent } from "./service";

// Who besides the office may change a student's details, and how:
//   - A class teacher whose "can edit students" switch is on edits their own class's students'
//     profile details directly (TEACHER_FIELDS). Never reg no, class, roll, fees, transport,
//     login or marking a student left.
//   - A student whose "can edit profile" switch is on asks for changes to their contact and
//     family details (STUDENT_FIELDS). The request waits until their class teacher (if allowed
//     to edit) or the office approves it; only then does it reach the record.
// The Super Admin, Admin and Principal turn these on, for one person or in bulk.
// Every change to a student's details is logged: who, when, from where, old → new.

export type Actor = { id: number; role: string };
type Changes = Record<string, { old: unknown; new: unknown }>;

export const TEACHER_FIELDS = [
  "name", "dob", "gender", "bloodGroup", "category", "nationality",
  "fatherName", "fatherContact", "motherName", "motherContact", "contactNumber", "address",
  "aadharNumber", "apaarId", "previousSchool", "houseId", "photoUrl",
] as const;
// What the office can tick for a class teacher: the profile details above, plus roll no,
// admission date, transport (village and trip) and old dues. "transport" and "previousDues"
// are edited on the class sheet only.
export const TEACHER_OFFERABLE = [...TEACHER_FIELDS, "rollNo", "admissionDate", "transport", "previousDues"] as const;
const SHEET_ONLY = new Set(["transport", "previousDues"]);
export const STUDENT_FIELDS = ["fatherName", "fatherContact", "motherName", "motherContact", "contactNumber", "address", "bloodGroup", "photoUrl"] as const;
type Field = (typeof TEACHER_FIELDS)[number];

export const FIELD_LABELS: Record<string, string> = {
  name: "Name", rollNo: "Roll no", admissionNo: "Reg no", classSectionId: "Class", admissionDate: "Admission date",
  dob: "Date of birth", gender: "Gender", bloodGroup: "Blood group", category: "Category", nationality: "Nationality",
  fatherName: "Father's name", fatherContact: "Father's mobile", motherName: "Mother's name", motherContact: "Mother's mobile",
  contactNumber: "Student's mobile", address: "Address", aadharNumber: "Aadhaar", apaarId: "APAAR ID",
  previousSchool: "Previous school", houseId: "House", photoUrl: "Photo",
  transport: "Transport (village & trip)", previousDues: "Old dues",
};

const PHONE_FIELDS = new Set(["fatherContact", "motherContact", "contactNumber"]);
const ID_FIELDS = new Set(["aadharNumber", "apaarId"]);
const LOGGED_FIELDS = Object.keys(FIELD_LABELS);

// IDs never go into the change log or a request in full: last 4 characters only.
export const maskId = (v: unknown) => {
  const s = String(v ?? "").replace(/\s+/g, "");
  return s ? `${"•".repeat(Math.max(0, s.length - 4))}${s.slice(-4)}` : null;
};

// Comparable form of a stored or submitted value ("" and null both mean "not on record").
const norm = (field: string, v: unknown): string | number | null => {
  if (v === undefined || v === null || v === "") return null;
  if (field === "dob" || field === "admissionDate") {
    const d = new Date(v as any);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  if (field === "houseId" || field === "classSectionId") return Number(v);
  return String(v).trim() || null;
};

// Turns submitted form values into clean, checked values for the given fields. A field left
// out is "no change"; an empty one clears the value (except IDs: blank means no change, so a
// teacher who only sees the masked number can't wipe it by accident).
// The fields this teacher may edit. Before fields could be chosen, "allowed" meant the
// profile details, so a teacher switched on without a list keeps those.
export const teacherFieldsOf = (staff: { studentEditFields?: string[] | null } | null | undefined): string[] => {
  const list = (staff?.studentEditFields ?? []).filter((f) => (TEACHER_OFFERABLE as readonly string[]).includes(f));
  return list.length ? list : [...TEACHER_FIELDS];
};

// ON: may edit now. STOPPED: was allowed, the office has turned it off. OFF: never allowed.
export const teacherEditStateOf = (staff: { canEditStudents?: boolean; studentEditFields?: string[] | null } | null | undefined) =>
  staff?.canEditStudents ? "ON" : staff?.studentEditFields?.length ? "STOPPED" : "OFF";

export const STOPPED_MESSAGE = "Editing of student details has been stopped by the school office. Please contact the office.";
export const NOT_ALLOWED_MESSAGE = "Editing student details isn't turned on for you. Please contact the school office.";

export const cleanValues = async (raw: Record<string, unknown>, fields: readonly string[]) => {
  const out: Record<string, any> = {};
  for (const f of fields) {
    if (!(f in raw) || raw[f] === undefined) continue;
    let v: any = raw[f];
    if (typeof v === "string") v = v.trim();
    if (v === "") v = null;

    if (ID_FIELDS.has(f)) {
      if (v === null) continue;
      out[f] = String(v).replace(/\s+/g, "");
      continue;
    }
    if (v === null) {
      if (f === "name") throw httpError(400, "Name can't be empty");
      if (f === "rollNo") throw httpError(400, "Roll no can't be empty");
      out[f] = null;
      continue;
    }
    switch (f) {
      case "dob": {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw httpError(400, "Date of birth must be a date");
        const d = new Date(`${v}T00:00:00Z`);
        if (Number.isNaN(d.getTime()) || d > new Date()) throw httpError(400, "Date of birth isn't valid");
        out[f] = d;
        break;
      }
      case "admissionDate": {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw httpError(400, "Admission date must be a date");
        const d = new Date(`${v}T00:00:00Z`);
        if (Number.isNaN(d.getTime()) || d > new Date()) throw httpError(400, "Admission date isn't valid");
        out[f] = d;
        break;
      }
      case "rollNo": {
        const r = String(v);
        if (r.length > 10) throw httpError(400, "Roll no is too long");
        out[f] = r;
        break;
      }
      case "gender":
        if (!Object.values(Gender).includes(v)) throw httpError(400, "Choose a gender from the list");
        out[f] = v;
        break;
      case "category":
        if (!Object.values(StudentCategory).includes(v)) throw httpError(400, "Choose a category from the list");
        out[f] = v;
        break;
      case "houseId": {
        const house = await prisma.house.findUnique({ where: { id: Number(v) } });
        if (!house || !house.isActive) throw httpError(400, "Choose a house from the list");
        out[f] = house.id;
        break;
      }
      case "photoUrl":
        if (typeof v !== "string" || !/^https:\/\/res\.cloudinary\.com\//.test(v) || v.length > 500) throw httpError(400, "Upload the photo through the ERP first");
        out[f] = v;
        break;
      default: {
        const s = String(v);
        if (s.length > (f === "address" ? 400 : 120)) throw httpError(400, `${FIELD_LABELS[f] ?? f} is too long`);
        if (PHONE_FIELDS.has(f)) {
          const digits = s.replace(/\D/g, "");
          if (!/^[+\d][\d\s-]*$/.test(s) || digits.length < 10 || digits.length > 13) throw httpError(400, `${FIELD_LABELS[f]} should be a 10-digit mobile number`);
          out[f] = digits.length > 10 && digits.startsWith("91") ? digits.slice(-10) : digits; // stored as digits, like the rest
          break;
        }
        out[f] = s;
      }
    }
  }
  return out;
};

// Old → new for the fields that actually change (IDs masked).
const diff = (before: Record<string, any>, values: Record<string, any>): Changes => {
  const changes: Changes = {};
  for (const [f, v] of Object.entries(values)) {
    if (!LOGGED_FIELDS.includes(f)) continue;
    if (norm(f, before[f]) === norm(f, v)) continue;
    changes[f] = ID_FIELDS.has(f) ? { old: maskId(before[f]), new: maskId(v) } : { old: norm(f, before[f]), new: norm(f, v) };
  }
  return changes;
};

export const diffValues = (before: Record<string, any>, values: Record<string, any>) => diff(before, values);

export const logEdit = (db: any, actor: Actor, studentId: number, source: string, changes: Changes) =>
  Object.keys(changes).length
    ? db.studentEditLog.create({ data: { studentId, userId: actor.id, role: actor.role, source, changes } })
    : null;

// Writes the values that changed, logs them, and returns what changed.
export const applyStudentChanges = async (actor: Actor, studentId: number, values: Record<string, any>, source: string) => {
  const before = await prisma.student.findUnique({ where: { id: studentId } });
  if (!before) throw httpError(404, "Student not found");
  const changes = diff(before, values);
  const changed = Object.fromEntries(Object.keys(changes).map((f) => [f, values[f]]));
  if (Object.keys(changed).length) {
    await updateStudent(studentId, changed as any); // checks Aadhaar / APAAR format and clashes
    await logEdit(prisma, actor, studentId, source, changes);
  }
  return changes;
};

// Office edit (full form): log what changed. Called around the existing update.
export const officeChangesFor = async (studentId: number, values: Record<string, any>) => {
  const before = await prisma.student.findUnique({ where: { id: studentId } });
  return before ? diff(before, values) : {};
};

// ---------- Class teachers ----------

// The class teacher may edit this student when their switch is on and the student is in a
// class they're the class teacher of.
export const teacherEditAccess = async (userId: number, studentId: number) => {
  const staff = await findStaffByUserId(userId);
  const student = await prisma.student.findUnique({ where: { id: studentId }, include: { classSection: true } });
  if (!student) throw httpError(404, "Student not found");
  const isClassTeacher = !!staff && student.classSection?.classTeacherId === staff.id;
  return { staff, student, allowed: isClassTeacher && !!staff?.canEditStudents, isClassTeacher, fields: teacherFieldsOf(staff), state: teacherEditStateOf(staff) };
};

// The one-student form (mainly for the photo): the fields the office allowed this teacher,
// apart from transport and old dues, which are on the class sheet.
const formFieldsOf = (fields: string[]) => fields.filter((f) => !SHEET_ONLY.has(f) && f !== "rollNo");

export const getTeacherEditForm = async (userId: number, studentId: number) => {
  const { student, allowed, isClassTeacher, fields, state } = await teacherEditAccess(userId, studentId);
  if (!isClassTeacher) throw httpError(403, "You're not this student's class teacher");
  if (!allowed) throw httpError(403, state === "STOPPED" ? STOPPED_MESSAGE : NOT_ALLOWED_MESSAGE);
  const s: any = student;
  const houses = await prisma.house.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, color: true } });
  const formFields = formFieldsOf(fields);
  return {
    student: { id: s.id, name: s.name, rollNo: s.rollNo, admissionNo: s.admissionNo, classSection: `${s.classSection.className} - ${s.classSection.section}` },
    fields: formFields,
    values: Object.fromEntries(formFields.map((f) => [f, f === "dob" || f === "admissionDate" ? norm(f, s[f]) : s[f] ?? null])),
    idsOnFile: { aadharNumber: s.aadharNumber ?? null, apaarId: s.apaarId ?? null },
    houses,
  };
};

export const teacherUpdateStudent = async (actor: Actor, studentId: number, raw: Record<string, unknown>) => {
  const { allowed, isClassTeacher, fields, state } = await teacherEditAccess(actor.id, studentId);
  if (!isClassTeacher) throw httpError(403, "You're not this student's class teacher");
  if (!allowed) throw httpError(403, state === "STOPPED" ? STOPPED_MESSAGE : NOT_ALLOWED_MESSAGE);
  const values = await cleanValues(raw, formFieldsOf(fields));
  return applyStudentChanges(actor, studentId, values, "CLASS_TEACHER");
};

// ---------- Students' change requests ----------

const shapeRequest = (r: any) => ({
  id: r.id,
  status: r.status,
  createdAt: r.createdAt,
  reviewedAt: r.reviewedAt,
  reviewNote: r.reviewNote,
  changes: Object.entries(r.changes as Changes).map(([field, c]) => ({ field, label: FIELD_LABELS[field] ?? field, old: c.old, new: c.new })),
  student: r.student
    ? {
        id: r.student.id,
        name: r.student.name,
        rollNo: r.student.rollNo,
        admissionNo: r.student.admissionNo,
        classSection: r.student.classSection ? `${r.student.classSection.className} - ${r.student.classSection.section}` : null,
        classSectionId: r.student.classSectionId,
      }
    : undefined,
});

export const getMyRequestState = async (userId: number) => {
  const student = await prisma.student.findUnique({ where: { userId } });
  if (!student) throw httpError(404, "No student profile linked to this account");
  const [pending, last] = await Promise.all([
    prisma.studentProfileRequest.findFirst({ where: { studentId: student.id, status: "PENDING" }, orderBy: { id: "desc" } }),
    prisma.studentProfileRequest.findFirst({ where: { studentId: student.id, status: { in: ["APPROVED", "REJECTED"] } }, orderBy: { id: "desc" } }),
  ]);
  return {
    canEditProfile: student.canEditProfile,
    fields: STUDENT_FIELDS.map((f) => ({ field: f, label: FIELD_LABELS[f] })),
    pending: pending ? shapeRequest(pending) : null,
    lastDecision: last ? shapeRequest(last) : null,
  };
};

// One open request per student: sending again replaces the one still waiting.
export const submitMyRequest = async (userId: number, raw: Record<string, unknown>) => {
  const student = await prisma.student.findUnique({ where: { userId } });
  if (!student) throw httpError(404, "No student profile linked to this account");
  if (!student.isActive) throw httpError(403, "Your record is closed. Please contact the school office.");
  if (!student.canEditProfile) throw httpError(403, "Changing your details isn't turned on. Please contact your class teacher or the school office.");
  const values = await cleanValues(raw, STUDENT_FIELDS);
  const changes = diff(student, values);
  if (!Object.keys(changes).length) throw httpError(400, "Nothing has changed");
  return prisma.$transaction(async (tx: any) => {
    await tx.studentProfileRequest.updateMany({ where: { studentId: student.id, status: "PENDING" }, data: { status: "WITHDRAWN", reviewedAt: new Date() } });
    const r = await tx.studentProfileRequest.create({ data: { studentId: student.id, changes, requestedByUserId: userId } });
    return shapeRequest(r);
  });
};

export const withdrawMyRequest = async (userId: number) => {
  const student = await prisma.student.findUnique({ where: { userId } });
  if (!student) throw httpError(404, "No student profile linked to this account");
  const { count } = await prisma.studentProfileRequest.updateMany({ where: { studentId: student.id, status: "PENDING" }, data: { status: "WITHDRAWN", reviewedAt: new Date() } });
  if (!count) throw httpError(404, "There's no request waiting");
  return { withdrawn: count };
};

const requestInclude = { student: { include: { classSection: true } } } as const;

// Office: every class. A class teacher: only their own classes, and only when they may edit.
export const listRequests = async (actor: Actor, query: { status?: unknown; classSectionId?: unknown }) => {
  const status = typeof query.status === "string" && ["PENDING", "APPROVED", "REJECTED"].includes(query.status) ? query.status : "PENDING";
  const where: any = { status };
  if (actor.role === "TEACHER") {
    const staff = await findStaffByUserId(actor.id);
    if (!staff?.canEditStudents) return [];
    where.student = { classSection: { classTeacherId: staff.id } };
  }
  if (query.classSectionId) where.student = { ...(where.student ?? {}), classSectionId: Number(query.classSectionId) };
  const rows = await prisma.studentProfileRequest.findMany({ where, include: requestInclude, orderBy: { createdAt: status === "PENDING" ? "asc" : "desc" }, take: 200 });
  return rows.map(shapeRequest);
};

export const reviewRequest = async (actor: Actor, requestId: number, body: { approve?: unknown; note?: unknown }) => {
  const req = await prisma.studentProfileRequest.findUnique({ where: { id: requestId }, include: requestInclude });
  if (!req) throw httpError(404, "Request not found");
  if (req.status !== "PENDING") throw httpError(409, "This request has already been dealt with");
  if (actor.role === "TEACHER") {
    const { allowed } = await teacherEditAccess(actor.id, req.studentId);
    if (!allowed) throw httpError(403, "Only this student's class teacher (with editing turned on) or the office can review this");
  }
  const approve = body.approve === true;
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";
  if (!approve && note.length < 3) throw httpError(400, "Say why it's rejected, so the student knows what to fix");

  if (approve) {
    // Values are checked again: the record may have changed since the student asked.
    const raw = Object.fromEntries(Object.entries(req.changes as Changes).map(([f, c]) => [f, c.new]));
    const values = await cleanValues(raw, STUDENT_FIELDS);
    await applyStudentChanges(actor, req.studentId, values, "STUDENT_REQUEST");
  }
  const r = await prisma.studentProfileRequest.update({
    where: { id: requestId },
    data: { status: approve ? "APPROVED" : "REJECTED", reviewedByUserId: actor.id, reviewNote: note || null, reviewedAt: new Date() },
    include: requestInclude,
  });
  return shapeRequest(r);
};

// ---------- Switches: who may edit (Super Admin, Admin, Principal) ----------

// Students: one, a list, a whole class, or the whole school.
export const setStudentEditPermission = async (body: { studentIds?: unknown; classSectionId?: unknown; all?: unknown; allowed?: unknown }) => {
  if (typeof body.allowed !== "boolean") throw httpError(400, "Say whether to allow or stop it");
  const where: any = { isActive: true };
  if (Array.isArray(body.studentIds) && body.studentIds.length) where.id = { in: body.studentIds.map(Number).filter((n) => Number.isInteger(n) && n > 0) };
  else if (body.classSectionId) where.classSectionId = Number(body.classSectionId);
  else if (body.all !== true) throw httpError(400, "Choose the students");
  const { count } = await prisma.student.updateMany({ where, data: { canEditProfile: body.allowed } });
  return { updated: count };
};

// Per class: how many students may currently ask for changes.
export const studentPermissionSummary = async () => {
  const session = await prisma.academicSession.findFirst({ where: { isCurrent: true } });
  const classes = await prisma.classSection.findMany({ where: session ? { sessionId: session.id } : undefined, select: { id: true, className: true, section: true } });
  const counts = await prisma.student.groupBy({ by: ["classSectionId", "canEditProfile"], where: { isActive: true, classSectionId: { in: classes.map((c: any) => c.id) } }, _count: { _all: true } });
  return classes.map((c: any) => {
    const rows = counts.filter((r: any) => r.classSectionId === c.id);
    return {
      classSectionId: c.id,
      className: c.className,
      section: c.section,
      total: rows.reduce((t: number, r: any) => t + r._count._all, 0),
      allowed: rows.filter((r: any) => r.canEditProfile).reduce((t: number, r: any) => t + r._count._all, 0),
    };
  });
};

// Class teachers of this session's classes, with their switch.
export const listClassTeacherPermissions = async () => {
  const session = await prisma.academicSession.findFirst({ where: { isCurrent: true } });
  const classes = await prisma.classSection.findMany({
    where: { ...(session ? { sessionId: session.id } : {}), classTeacherId: { not: null } },
    select: { id: true, className: true, section: true, classTeacher: { select: { id: true, canEditStudents: true, studentEditFields: true, user: { select: { name: true } } } } },
  });
  const byStaff = new Map<number, { staffId: number; name: string; canEditStudents: boolean; state: string; fields: string[]; classes: string[] }>();
  for (const c of classes as any[]) {
    const t = c.classTeacher;
    if (!t) continue;
    const row = byStaff.get(t.id) ?? { staffId: t.id, name: t.user?.name ?? "Teacher", canEditStudents: t.canEditStudents, state: teacherEditStateOf(t), fields: teacherFieldsOf(t), classes: [] as string[] };
    row.classes.push(`${c.className} ${c.section}`);
    byStaff.set(t.id, row);
  }
  return [...byStaff.values()].sort((a, b) => a.name.localeCompare(b.name));
};

// Allowing needs the list of fields; stopping keeps the list, so the teacher's page can say
// the office stopped it (and allowing again can start from the same ticks).
export const teacherOfferableFields = () => TEACHER_OFFERABLE.map((f) => ({ field: f, label: FIELD_LABELS[f] ?? f }));

export const setTeacherEditPermission = async (body: { staffIds?: unknown; allClassTeachers?: unknown; allowed?: unknown; fields?: unknown }) => {
  if (typeof body.allowed !== "boolean") throw httpError(400, "Say whether to allow or stop it");
  let ids: number[];
  if (body.allClassTeachers === true) ids = (await listClassTeacherPermissions()).map((t) => t.staffId);
  else if (Array.isArray(body.staffIds) && body.staffIds.length) ids = body.staffIds.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  else throw httpError(400, "Choose the teachers");
  let fields: string[] | undefined;
  if (body.allowed) {
    if (!Array.isArray(body.fields) || !body.fields.length) throw httpError(400, "Tick at least one detail the teacher may edit");
    const bad = body.fields.filter((f) => !(TEACHER_OFFERABLE as readonly string[]).includes(String(f)));
    if (bad.length) throw httpError(400, `Unknown detail: ${bad.join(", ")}`);
    fields = TEACHER_OFFERABLE.filter((f) => (body.fields as unknown[]).includes(f));
  }
  const { count } = await prisma.staff.updateMany({ where: { id: { in: ids } }, data: { canEditStudents: body.allowed, ...(fields ? { studentEditFields: fields } : {}) } });
  return { updated: count };
};

// ---------- Change log ----------

export const getEditLog = async (studentId: number) => {
  const rows = await prisma.studentEditLog.findMany({ where: { studentId }, orderBy: { createdAt: "desc" }, take: 100 });
  const userIds = [...new Set(rows.map((r: any) => r.userId))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
  const [houses, classes] = await Promise.all([
    prisma.house.findMany({ select: { id: true, name: true } }),
    prisma.classSection.findMany({ select: { id: true, className: true, section: true } }),
  ]);
  const houseName = (v: unknown) => (v == null ? null : houses.find((h: any) => h.id === Number(v))?.name ?? `House #${v}`);
  const className = (v: unknown) => {
    const c: any = v == null ? null : classes.find((x: any) => x.id === Number(v));
    return v == null ? null : c ? `${c.className} ${c.section}` : `Class #${v}`;
  };
  const show = (field: string, v: unknown) => (field === "houseId" ? houseName(v) : field === "classSectionId" ? className(v) : v);
  const nameOf = new Map(users.map((u: any) => [u.id, u.name]));
  return rows.map((r: any) => ({
    id: r.id,
    at: r.createdAt,
    by: nameOf.get(r.userId) ?? "Unknown",
    role: r.role,
    source: r.source,
    changes: Object.entries(r.changes as Changes).map(([field, c]) => ({
      field,
      label: FIELD_LABELS[field] ?? field,
      old: show(field, c.old),
      new: show(field, c.new),
    })),
  }));
};

export type { Field };
