import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";
import { cleanOtherPlace, placeName, villageOptions } from "../transport/transportZoneService";
import { dropTripIfVillages } from "../transport/service";
import { findStaffByUserId } from "../staff/service";
import { syncCurrentEnrollment } from "../sessions/enrollmentService";
import { createAuditLog } from "../fees/ledgerService";
import { getDuesHead, getDuesPeriod, parseDuesAmount, previousDuesFor, setPreviousDuesTx } from "../fees/previousDuesService";
import { aadhaarFormatError, findIdConflict, ID_LABELS } from "./service";
import {
  cleanValues,
  diffValues,
  FIELD_LABELS,
  logEdit,
  NOT_ALLOWED_MESSAGE,
  STOPPED_MESSAGE,
  TEACHER_FIELDS,
  teacherEditStateOf,
  teacherFieldsOf,
  type Actor,
} from "./profileEditService";

// The class sheet: a class teacher sees their whole class on one page with the details the
// office allowed them to edit, already filled in, changes what's wrong and saves it all at
// once. Nothing is saved if any row has a problem — the rows with problems are marked
// instead. Every change is logged against the student (Changes tab), with the teacher's name.
//
//  - Profile details, roll no and admission date go on the student's record.
//  - Transport (village and trip) can be corrected while the student's transport hasn't been
//    billed yet. After that, changing the village changes fees already billed, so the office
//    does it (End transport, then the new village).
//  - Old dues ("Previous Dues" from the old records) are set the same way the office sets
//    them: never below what's already been paid or waived, and written to the fee audit log.

const PROFILE_FIELDS = [...TEACHER_FIELDS.filter((f) => f !== "photoUrl"), "rollNo", "admissionDate"] as string[];
const ID_FIELDS = ["aadharNumber", "apaarId"] as const;
const DATE_FIELDS = new Set(["dob", "admissionDate"]);

const ymd = (d: Date | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const istToday = () => new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())}T00:00:00Z`);
const rollOrder = (a: { rollNo: string }, b: { rollNo: string }) => (Number(a.rollNo) || 9999) - (Number(b.rollNo) || 9999) || a.rollNo.localeCompare(b.rollNo);

// Class teacher of this class, with editing on — or a message saying why not.
const sheetAccess = async (userId: number, classSectionId: number) => {
  const staff = await findStaffByUserId(userId);
  const cs = await prisma.classSection.findUnique({ where: { id: classSectionId }, select: { id: true, className: true, section: true, classTeacherId: true, sessionId: true } });
  if (!cs) throw httpError(404, "Class not found");
  if (!staff || cs.classTeacherId !== staff.id) throw httpError(403, "Only the class teacher of this class can edit its students");
  const state = teacherEditStateOf(staff);
  const fields = teacherFieldsOf(staff).filter((f) => f !== "photoUrl"); // photos: one student at a time
  return { staff, cs, state, fields };
};

const transportHeadId = async () => (await prisma.feeHead.findUnique({ where: { name: "Transport Fee" }, select: { id: true } }))?.id ?? null;

// Students whose transport has been billed at least once (their village can't be changed here).
const transportBilled = async (studentIds: number[]) => {
  const head = await transportHeadId();
  if (!head || !studentIds.length) return new Set<number>();
  const rows = await prisma.feeCharge.findMany({
    where: { studentId: { in: studentIds }, feeHeadId: head, status: { notIn: ["CANCELLED", "VOID"] } },
    select: { studentId: true },
    distinct: ["studentId"],
  });
  return new Set(rows.map((r: any) => r.studentId));
};

const loadClass = (classSectionId: number) =>
  prisma.student.findMany({
    where: { classSectionId, isActive: true },
    include: {
      transportRoute: { select: { id: true, routeName: true } },
      transportAssignments: { where: { status: "ACTIVE" }, include: { village: { select: { id: true, name: true } } }, orderBy: { startDate: "desc" } },
    },
  });

const transportLabel = (villageName: string | null | undefined, routeName: string | null | undefined) =>
  villageName ? `${villageName}${routeName ? ` · ${routeName}` : ""}` : "Not on transport";

export const getClassSheet = async (userId: number, classSectionId: number) => {
  const { cs, state, fields } = await sheetAccess(userId, classSectionId);
  const base = { classSection: { id: cs.id, label: `${cs.className} - ${cs.section}` }, state, labels: FIELD_LABELS };
  if (state !== "ON") return { ...base, message: state === "STOPPED" ? STOPPED_MESSAGE : NOT_ALLOWED_MESSAGE, fields: [], rows: [], options: null };

  const students = (await loadClass(classSectionId)).sort(rollOrder);
  const ids = students.map((s: any) => s.id);
  const [houses, villages, routes, billed, dues, period] = await Promise.all([
    prisma.house.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true } }),
    fields.includes("transport") ? villageOptions() : [],
    fields.includes("transport") ? prisma.transportRoute.findMany({ orderBy: { routeName: "asc" }, select: { id: true, routeName: true } }) : [],
    fields.includes("transport") ? transportBilled(ids) : new Set<number>(),
    fields.includes("previousDues") ? previousDuesFor(ids) : new Map(),
    fields.includes("previousDues") ? getDuesPeriod() : null,
  ]);

  return {
    ...base,
    fields,
    duesBilledOn: period?.label ?? null,
    options: {
      houses,
      villages,
      routes: routes.map((r: any) => ({ id: r.id, name: r.routeName })),
    },
    rows: students.map((s: any) => {
      const values: Record<string, unknown> = {};
      for (const f of fields) {
        if (f === "transport") {
          const a = s.transportAssignments[0];
          values.transport = { villageId: a?.village?.id ?? null, otherPlace: a?.otherPlace ?? null, routeId: s.transportRouteId ?? null };
        } else if (f === "previousDues") {
          values.previousDues = (dues as Map<number, any>).get(s.id)?.amount ?? 0;
        } else values[f] = DATE_FIELDS.has(f) ? ymd(s[f]) : s[f] ?? null;
      }
      const d = (dues as Map<number, any>).get(s.id);
      return {
        id: s.id,
        name: s.name,
        rollNo: s.rollNo,
        admissionNo: s.admissionNo,
        values,
        transportLocked: billed.has(s.id),
        duesMinimum: d?.minimum ?? 0,
      };
    }),
  };
};

type SheetRow = { id: number; values: Record<string, unknown> };

export const saveClassSheet = async (actor: Actor, classSectionId: number, body: { rows?: unknown }) => {
  const { cs, state, fields } = await sheetAccess(actor.id, classSectionId);
  if (state !== "ON") throw httpError(403, state === "STOPPED" ? STOPPED_MESSAGE : NOT_ALLOWED_MESSAGE);
  if (!Array.isArray(body.rows)) throw httpError(400, "Nothing to save");
  const rows = body.rows as SheetRow[];

  const students = await loadClass(classSectionId);
  const byId = new Map(students.map((s: any) => [s.id, s]));
  const profileFields = PROFILE_FIELDS.filter((f) => fields.includes(f));
  const canTransport = fields.includes("transport");
  const canDues = fields.includes("previousDues");
  const [billed, dues, period, villages, routes] = await Promise.all([
    canTransport ? transportBilled(students.map((s: any) => s.id)) : new Set<number>(),
    canDues ? previousDuesFor(students.map((s: any) => s.id)) : new Map(),
    canDues ? getDuesPeriod() : null,
    canTransport ? prisma.transportVillage.findMany({ where: { isActive: true } }) : [],
    canTransport ? prisma.transportRoute.findMany() : [],
  ]);
  const villageById = new Map(villages.map((v: any) => [v.id, v]));
  const routeById = new Map(routes.map((r: any) => [r.id, r]));

  const errors: Record<number, string[]> = {};
  const fail = (id: number, msg: string) => (errors[id] ??= []).push(msg);

  type Plan = { s: any; values: Record<string, any>; changes: Record<string, { old: unknown; new: unknown }>; transport?: { villageId: number | null; otherPlace: string | null; routeId: number | null }; dues?: number };
  const plans: Plan[] = [];
  const idSeen = new Map<string, number>(); // "aadharNumber:1234…" -> student id, within this save

  for (const row of rows) {
    const s: any = byId.get(Number(row?.id));
    if (!s) throw httpError(400, "A student on the sheet isn't in this class any more. Reload the page and try again.");
    const raw = row.values && typeof row.values === "object" ? row.values : {};
    const plan: Plan = { s, values: {}, changes: {} };

    try {
      plan.values = await cleanValues(raw, profileFields);
    } catch (e: any) {
      fail(s.id, e.message);
    }
    plan.changes = diffValues(s, plan.values);
    for (const f of Object.keys(plan.values)) if (!(f in plan.changes)) delete plan.values[f];

    for (const key of ID_FIELDS) {
      const v = plan.values[key];
      if (v === undefined) continue;
      const formatError = key === "aadharNumber" ? aadhaarFormatError(v) : null;
      if (formatError) fail(s.id, formatError);
      const other = await findIdConflict(key, v, s.id);
      if (other) fail(s.id, `This ${ID_LABELS[key]} is already on ${other.name}'s record (Adm ${other.admissionNo}${other.className ? `, ${other.className}` : ""})`);
      const seenBy = idSeen.get(`${key}:${v}`);
      if (seenBy) fail(s.id, `Same ${ID_LABELS[key]} as ${(byId.get(seenBy) as any)?.name} on this sheet`);
      idSeen.set(`${key}:${v}`, s.id);
    }

    if (canTransport && raw.transport !== undefined) {
      const t: any = raw.transport ?? {};
      const villageId = t.villageId ? Number(t.villageId) : null;
      const routeId = villageId && t.routeId ? Number(t.routeId) : null;
      const current = { villageId: s.transportAssignments[0]?.village?.id ?? null, routeId: s.transportRouteId ?? null };
      const village: any = villageId ? villageById.get(villageId) : null;
      let otherPlace: string | null = null;
      let placeOk = true;
      try {
        otherPlace = await cleanOtherPlace(village, t.otherPlace);
      } catch (e: any) {
        placeOk = false;
        fail(s.id, e.message);
      }
      const villageChanged = villageId !== current.villageId;
      const placeChanged = villageChanged || (otherPlace ?? null) !== (s.transportAssignments[0]?.otherPlace ?? null);
      if (placeOk && (placeChanged || routeId !== current.routeId)) {
        if (villageId && !village) fail(s.id, "Choose a village from the list");
        else if (routeId && !routeById.has(routeId)) fail(s.id, "Choose a trip from the list");
        else if (villageChanged && billed.has(s.id)) fail(s.id, "Transport has already been billed for this student, so the village can't be changed here. Ask the office.");
        else {
          plan.transport = { villageId, otherPlace, routeId };
          const oldV = placeName(s.transportAssignments[0]), oldR = s.transportRoute?.routeName;
          const newV = villageId ? otherPlace || village.name : null, newR = routeId ? (routeById.get(routeId) as any).routeName : null;
          plan.changes.transport = { old: transportLabel(oldV, oldR), new: transportLabel(newV, newR) };
        }
      }
    }

    if (canDues && raw.previousDues !== undefined && raw.previousDues !== null && raw.previousDues !== "") {
      const d = (dues as Map<number, any>).get(s.id);
      try {
        const amount = parseDuesAmount(raw.previousDues);
        if (amount !== (d?.amount ?? 0)) {
          if (!period) fail(s.id, "Old dues can't be set until the office sets when billing starts");
          else if (amount < (d?.minimum ?? 0)) fail(s.id, `₹${d.minimum} of the old dues is already paid or waived, so it can't be less than that. Ask the office.`);
          else {
            plan.dues = amount;
            plan.changes.previousDues = { old: d?.amount ?? 0, new: amount };
          }
        }
      } catch (e: any) {
        fail(s.id, e.message);
      }
    }

    if (Object.keys(plan.changes).length) plans.push(plan);
  }

  // Roll numbers stay unique in the class after every change on the sheet.
  const finalRoll = new Map<number, string>(students.map((s: any) => [s.id as number, String(s.rollNo)]));
  for (const p of plans) if (p.values.rollNo !== undefined) finalRoll.set(p.s.id, p.values.rollNo);
  const byRoll = new Map<string, number[]>();
  for (const [id, r] of finalRoll) byRoll.set(String(r).trim(), [...(byRoll.get(String(r).trim()) ?? []), id]);
  for (const [roll, ids] of byRoll) {
    if (ids.length < 2) continue;
    // Shared before this save and nobody's roll was touched: not this sheet's problem.
    if (!ids.some((id) => plans.some((p) => p.s.id === id && p.values.rollNo !== undefined))) continue;
    for (const id of ids) fail(id, `Roll ${roll} is also given to ${ids.filter((x) => x !== id).map((x) => (byId.get(x) as any)?.name).join(", ")}`);
  }

  const errorCount = Object.keys(errors).length;
  if (errorCount) return { saved: false as const, errors, message: `Nothing was saved: ${errorCount} student${errorCount === 1 ? " has" : "s have"} a problem (marked in red). Fix them and save again.` };
  if (!plans.length) return { saved: true as const, changedStudents: 0, changes: 0, message: "Nothing has changed" };

  const duesHead = plans.some((p) => p.dues !== undefined) ? await getDuesHead() : null;
  const transportStart = (() => {
    const today = istToday();
    if (!period) return today;
    const [y, m] = [period.month === 12 ? period.year + 1 : period.year, period.month === 12 ? 1 : period.month + 1];
    const billingStart = new Date(Date.UTC(y, m - 1, 1));
    return billingStart > today ? billingStart : today;
  })();
  const audits: any[] = [];

  await prisma.$transaction(
    async (tx: any) => {
      // Rolls first through a temporary value, so two students can swap rolls.
      const rollMoves = plans.filter((p) => p.values.rollNo !== undefined);
      for (const p of rollMoves) await tx.student.update({ where: { id: p.s.id }, data: { rollNo: `~${p.s.id}` } });

      for (const p of plans) {
        const { s } = p;
        if (Object.keys(p.values).length) {
          await tx.student.update({ where: { id: s.id }, data: p.values });
          if (p.values.rollNo !== undefined) await syncCurrentEnrollment(tx, s.id);
        }
        if (p.transport) {
          const { villageId, otherPlace, routeId } = p.transport;
          const active = s.transportAssignments;
          if (!villageId) {
            // Not billed (checked above): the record was wrong, so it goes.
            if (active.length) await tx.studentTransportAssignment.deleteMany({ where: { id: { in: active.map((a: any) => a.id) } } });
          } else if (active.length) {
            if (active[0].village.id !== villageId) {
              const v: any = villageById.get(villageId);
              await tx.studentTransportAssignment.update({ where: { id: active[0].id }, data: { villageId, otherPlace, monthlyFee: v.monthlyFee } });
            } else if ((active[0].otherPlace ?? null) !== otherPlace) {
              // Same zone's Others entry, only the place name is corrected (the fee doesn't change).
              await tx.studentTransportAssignment.update({ where: { id: active[0].id }, data: { otherPlace } });
            }
          } else {
            const v: any = villageById.get(villageId);
            await tx.studentTransportAssignment.create({ data: { studentId: s.id, villageId, otherPlace, monthlyFee: v.monthlyFee, startDate: transportStart, status: "ACTIVE", policy: "FULL_MONTH" } });
          }
          await tx.student.update({ where: { id: s.id }, data: { transportRouteId: routeId } });
          await dropTripIfVillages(tx, s.id);
        }
        if (p.dues !== undefined && duesHead && period) {
          const r = await setPreviousDuesTx(
            tx,
            actor,
            { id: s.id, admissionNo: s.admissionNo, name: s.name, sessionId: cs.sessionId },
            duesHead,
            period,
            p.dues,
            `Set by class teacher on the ${cs.className} ${cs.section} class sheet`
          );
          if (r) audits.push(r.audit);
        }
        await logEdit(tx, actor, s.id, "CLASS_SHEET", p.changes);
      }
    },
    { timeout: 120_000, maxWait: 15_000 }
  );
  for (const a of audits) await createAuditLog(a);

  const changes = plans.reduce((t, p) => t + Object.keys(p.changes).length, 0);
  return { saved: true as const, changedStudents: plans.length, changes, message: `Saved ${changes} change${changes === 1 ? "" : "s"} for ${plans.length} student${plans.length === 1 ? "" : "s"}` };
};

// ---------- Transport on the one-student Edit form ----------
// The same rules as the sheet (dropdowns from the village and trip lists; locked once billed),
// for a class teacher whose ticked details include transport.

export const studentTransportForm = async (userId: number, studentId: number) => {
  const student = await prisma.student.findUnique({ where: { id: studentId }, select: { classSectionId: true } });
  if (!student) throw httpError(404, "Student not found");
  const { state, fields } = await sheetAccess(userId, student.classSectionId);
  if (state !== "ON" || !fields.includes("transport")) return null;
  const [s, villages, routes, billed] = await Promise.all([
    prisma.student.findUniqueOrThrow({
      where: { id: studentId },
      include: { transportAssignments: { where: { status: "ACTIVE" }, select: { villageId: true, otherPlace: true }, orderBy: { startDate: "desc" } } },
    }),
    villageOptions(),
    prisma.transportRoute.findMany({ orderBy: { routeName: "asc" }, select: { id: true, routeName: true } }),
    transportBilled([studentId]),
  ]);
  return {
    villageId: (s as any).transportAssignments[0]?.villageId ?? null,
    otherPlace: (s as any).transportAssignments[0]?.otherPlace ?? null,
    routeId: s.transportRouteId ?? null,
    locked: billed.has(studentId),
    villages,
    routes: routes.map((r: any) => ({ id: r.id, name: r.routeName })),
  };
};

// Saves the one-student form when it includes transport: through the sheet's checks, so it's
// all or nothing, and logged the same way. Returns the number of changes.
export const saveStudentDetails = async (actor: Actor, studentId: number, values: Record<string, unknown>) => {
  const student = await prisma.student.findUnique({ where: { id: studentId }, select: { classSectionId: true } });
  if (!student) throw httpError(404, "Student not found");
  const { fields } = await sheetAccess(actor.id, student.classSectionId);
  if (!fields.includes("transport")) throw httpError(403, "Changing transport isn't allowed for you. Please contact the school office.");
  const r = await saveClassSheet(actor, student.classSectionId, { rows: [{ id: studentId, values }] });
  if (!r.saved) throw httpError(400, Object.values(r.errors).flat().join(" ") || r.message);
  return r.changes;
};
