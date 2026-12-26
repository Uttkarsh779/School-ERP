import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";

// Routes = trips. Each route is one morning trip of a vehicle (vehicleId + tripNo), with the
// villages it picks up in stop order and a live count of students riding it (student's own
// trip overrides their village's trip).
export const listTransportRoutes = async () => {
  const [routes, assignments] = await Promise.all([
    prisma.transportRoute.findMany({
      include: {
        vehicles: true,
        vehicle: true,
        villages: { select: { id: true, name: true, stopOrder: true, _count: { select: { assignments: { where: { status: "ACTIVE" } } } } }, orderBy: [{ stopOrder: "asc" }, { name: "asc" }] },
        _count: { select: { students: { where: { isActive: true } } } },
      },
      orderBy: [{ routeName: "asc" }],
    }),
    prisma.studentTransportAssignment.findMany({
      where: { status: "ACTIVE", student: { isActive: true } },
      orderBy: { startDate: "desc" },
      select: {
        studentId: true,
        student: { select: { transportRouteId: true } },
        village: { select: { routeId: true } },
      },
    }),
  ]);

  const counts = new Map<number, number>();
  const seen = new Set<number>();
  for (const a of assignments as Array<{ studentId: number; student: { transportRouteId: number | null }; village: { routeId: number | null } | null }>) {
    if (seen.has(a.studentId)) continue;
    seen.add(a.studentId);
    const effectiveRouteId = a.student.transportRouteId ?? a.village?.routeId ?? null;
    if (effectiveRouteId !== null) counts.set(effectiveRouteId, (counts.get(effectiveRouteId) ?? 0) + 1);
  }

  return routes.map((r: any) => ({ ...r, studentCount: counts.get(r.id) ?? 0 }));
};

export const getTransportRouteById = (id: number) => prisma.transportRoute.findUnique({ where: { id } });

export type RouteData = { routeName?: string; stops?: string | null; vehicleId?: number | null; tripNo?: number | null; startTime?: string | null; isActive?: boolean };

const cleanRoute = (body: any, creating: boolean): RouteData => {
  const out: RouteData = {};
  if (body.routeName !== undefined || creating) {
    const name = String(body.routeName ?? "").trim();
    if (!name) throw httpError(400, "Enter the route / trip name");
    out.routeName = name;
  }
  if (body.stops !== undefined) out.stops = body.stops === null || String(body.stops).trim() === "" ? null : String(body.stops).trim();
  if (body.vehicleId !== undefined) {
    const v = body.vehicleId === null || body.vehicleId === "" ? null : Number(body.vehicleId);
    if (v !== null && !Number.isInteger(v)) throw httpError(400, "Choose a valid vehicle");
    out.vehicleId = v;
  }
  if (body.tripNo !== undefined) {
    const t = body.tripNo === null || body.tripNo === "" ? null : Number(body.tripNo);
    if (t !== null && (!Number.isInteger(t) || t < 1 || t > 9)) throw httpError(400, "Trip number must be 1 to 9");
    out.tripNo = t;
  }
  if (body.startTime !== undefined) {
    const s = body.startTime === null || body.startTime === "" ? null : String(body.startTime);
    if (s !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw httpError(400, "Start time must look like 07:15");
    out.startTime = s;
  }
  if (body.isActive !== undefined) out.isActive = Boolean(body.isActive);
  return out;
};

// The same vehicle can't have two trips with the same number.
const checkTripNo = async (data: RouteData, id?: number) => {
  const current = id ? await prisma.transportRoute.findUnique({ where: { id } }) : null;
  const vehicleId = data.vehicleId !== undefined ? data.vehicleId : current?.vehicleId ?? null;
  const tripNo = data.tripNo !== undefined ? data.tripNo : current?.tripNo ?? null;
  if (!vehicleId || !tripNo) return;
  const clash = await prisma.transportRoute.findFirst({ where: { vehicleId, tripNo, ...(id ? { id: { not: id } } : {}) } });
  if (clash) throw httpError(409, `This vehicle already has Trip ${tripNo} (${clash.routeName})`);
};

export const createTransportRoute = async (body: any) => {
  const data = cleanRoute(body, true);
  await checkTripNo(data);
  return prisma.transportRoute.create({ data: data as any });
};

export const updateTransportRoute = async (id: number, body: any) => {
  if (!(await prisma.transportRoute.findUnique({ where: { id } }))) throw httpError(404, "Route not found");
  const data = cleanRoute(body, false);
  await checkTripNo(data, id);
  return prisma.transportRoute.update({ where: { id }, data });
};

// Puts villages on a trip, in stop order. Villages taken off the list leave the trip; a village
// already on another trip moves to this one (a village is picked up by one trip).
export const setRouteVillages = async (id: number, villageIds: unknown) => {
  if (!Array.isArray(villageIds) || villageIds.some((v) => !Number.isInteger(Number(v)))) throw httpError(400, "villageIds must be a list of village ids");
  const ids = [...new Set(villageIds.map(Number))];
  if (!(await prisma.transportRoute.findUnique({ where: { id } }))) throw httpError(404, "Route not found");
  if (ids.length && (await prisma.transportVillage.count({ where: { id: { in: ids } } })) !== ids.length) throw httpError(400, "Some of those locations don't exist");
  if (ids.length && (await prisma.transportVillage.count({ where: { id: { in: ids }, isOther: true } }))) throw httpError(400, "A zone's Others entry can't be a stop: those students ride the trip set on their own record");
  await prisma.$transaction([
    prisma.transportVillage.updateMany({ where: { routeId: id, id: { notIn: ids.length ? ids : [0] } }, data: { routeId: null, stopOrder: null } }),
    ...ids.map((vid, i) => prisma.transportVillage.update({ where: { id: vid }, data: { routeId: id, stopOrder: i + 1 } })),
  ]);
  return prisma.transportRoute.findUnique({ where: { id }, include: { villages: { orderBy: { stopOrder: "asc" } } } });
};

// Vehicles, with their trips.
// A trip can be deleted only when nothing uses it: no villages on it and no student with it on
// their record. Otherwise it says what to move off first, and nothing is deleted.
export const deleteTransportRoute = async (id: number) => {
  const route = await prisma.transportRoute.findUnique({
    where: { id },
    include: {
      villages: { select: { name: true }, orderBy: { stopOrder: "asc" } },
      _count: { select: { students: { where: { isActive: true } } } },
    },
  });
  if (!route) throw httpError(404, "Route not found");
  const villages = route.villages.map((v: any) => v.name);
  const students = route._count.students;
  if (villages.length || students) {
    const parts = [
      villages.length ? `${villages.length} village${villages.length === 1 ? "" : "s"} (${villages.slice(0, 5).join(", ")}${villages.length > 5 ? ", …" : ""})` : "",
      students ? `${students} student${students === 1 ? "" : "s"} with this trip on their record` : "",
    ].filter(Boolean);
    throw httpError(409, `"${route.routeName}" can't be deleted: it still has ${parts.join(" and ")}. Remove ${villages.length ? "the villages (Villages button)" : ""}${villages.length && students ? " and " : ""}${students ? "the students (change their trip)" : ""} first.`);
  }
  await prisma.$transaction([
    // Old unused vehicle link, cleared so the trip can go.
    prisma.vehicle.updateMany({ where: { routeId: id }, data: { routeId: null } }),
    // Students who have left keep no link to a deleted trip.
    prisma.student.updateMany({ where: { transportRouteId: id }, data: { transportRouteId: null } }),
    prisma.transportRoute.delete({ where: { id } }),
  ]);
  return { id, routeName: route.routeName };
};

export const listVehicles = () =>
  prisma.vehicle.findMany({
    include: { route: true, trips: { select: { id: true, routeName: true, tripNo: true, startTime: true, isActive: true }, orderBy: [{ tripNo: "asc" }, { routeName: "asc" }] } },
    orderBy: [{ vehicleType: "asc" }, { vehicleNo: "asc" }],
  });

const text = (v: unknown) => (v === undefined ? undefined : v === null || String(v).trim() === "" ? null : String(v).trim());

const cleanVehicle = (body: any, creating: boolean) => {
  const data: any = {};
  if (body.vehicleNo !== undefined || creating) {
    const no = String(body.vehicleNo ?? "").trim().toUpperCase();
    if (!no) throw httpError(400, "Enter the vehicle number");
    data.vehicleNo = no;
  }
  for (const k of ["vehicleType", "model", "driverName", "driverContact", "ownerName", "ownerContact", "notes"]) {
    const v = text(body[k]);
    if (v !== undefined) data[k] = v;
  }
  if (body.capacity !== undefined) {
    const c = body.capacity === null || body.capacity === "" ? null : Number(body.capacity);
    if (c !== null && (!Number.isInteger(c) || c < 1 || c > 200)) throw httpError(400, "Seats must be a whole number from 1 to 200");
    data.capacity = c;
  }
  if (body.isActive !== undefined) data.isActive = Boolean(body.isActive);
  return data;
};

// "BR 45 A 1111", "br45a-1111" and "BR45A1111" are the same vehicle.
const plate = (no: string) => no.replace(/[^A-Z0-9]/gi, "").toUpperCase();
const uniqueNo = async (vehicleNo: string | undefined, id?: number) => {
  if (!vehicleNo) return;
  const all = await prisma.vehicle.findMany({ select: { id: true, vehicleNo: true } });
  const clash = all.find((v) => v.id !== id && plate(v.vehicleNo) === plate(vehicleNo));
  if (clash) throw httpError(409, `Vehicle ${clash.vehicleNo} is already added`);
};

export const createVehicle = async (body: any) => {
  const data = cleanVehicle(body, true);
  await uniqueNo(data.vehicleNo);
  return prisma.vehicle.create({ data });
};

export const updateVehicle = async (id: number, body: any) => {
  if (!(await prisma.vehicle.findUnique({ where: { id } }))) throw httpError(404, "Vehicle not found");
  const data = cleanVehicle(body, false);
  await uniqueNo(data.vehicleNo, id);
  return prisma.vehicle.update({ where: { id }, data });
};

// A student's vehicle is the trip set on them (Student.transportRouteId); until one is set they
// count on their village's trip. Moving a trip to another vehicle moves all its students.
export const tripLabel = (r: { routeName: string; tripNo?: number | null; vehicle?: { vehicleNo: string; vehicleType?: string | null } | null }) =>
  [r.vehicle ? `${r.vehicle.vehicleType ? `${r.vehicle.vehicleType} ` : ""}${r.vehicle.vehicleNo}` : "No vehicle", r.tripNo ? `Trip ${r.tripNo}` : null, r.routeName].filter(Boolean).join(" · ");
export const tripOptions = async () =>
  (
    await prisma.transportRoute.findMany({
      include: { vehicle: { select: { vehicleNo: true, vehicleType: true } } },
      orderBy: [{ tripNo: "asc" }, { routeName: "asc" }],
    })
  )
    .map((r: any) => ({ id: r.id, name: tripLabel(r), isActive: r.isActive }))
    .sort((a: any, b: any) => a.name.localeCompare(b.name, undefined, { numeric: true }));

// Setting a student's own trip (null = their village's trip).
export const assignStudentTransport = (studentId: number, transportRouteId: number | null) =>
  prisma.student.update({ where: { id: studentId }, data: { transportRouteId } });

// Students on transport with their place, their village's trip and their own trip, for the
// "Students & Vehicles" tab.
export const listStudentTrips = async () => {
  const [assignments, trips] = await Promise.all([
    prisma.studentTransportAssignment.findMany({
      where: { status: "ACTIVE", student: { isActive: true } },
      orderBy: { startDate: "desc" },
      include: {
        village: { select: { id: true, name: true, routeId: true } },
        student: { select: { id: true, name: true, admissionNo: true, rollNo: true, transportRouteId: true, classSection: { select: { id: true, className: true, section: true } } } },
      },
    }),
    tripOptions(),
  ]);
  const seen = new Set<number>();
  const rows: any[] = [];
  for (const a of assignments as any[]) {
    if (seen.has(a.studentId)) continue;
    seen.add(a.studentId);
    const s = a.student;
    rows.push({
      id: s.id, name: s.name, admissionNo: s.admissionNo, rollNo: s.rollNo,
      classSectionId: s.classSection?.id ?? null, className: s.classSection?.className ?? "", section: s.classSection?.section ?? "",
      villageId: a.villageId, place: a.otherPlace || a.village?.name || "",
      villageTripId: a.village?.routeId ?? null, ownTripId: s.transportRouteId ?? null,
    });
  }
  return { rows, trips };
};

// Moves many students to one trip at once (null = back to their village's trip).
export const setStudentsTrip = async (studentIds: unknown, routeId: unknown) => {
  if (!Array.isArray(studentIds) || !studentIds.length) throw httpError(400, "Tick at least one student");
  const ids = [...new Set(studentIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  const rid = routeId === null || routeId === "" || routeId === undefined ? null : Number(routeId);
  if (rid !== null && !(await prisma.transportRoute.findUnique({ where: { id: rid } }))) throw httpError(400, "Choose a trip from the list");
  const found = await prisma.student.count({ where: { id: { in: ids }, isActive: true } });
  if (found !== ids.length) throw httpError(400, "Some of those students aren't in the school any more. Reload and try again.");
  const r = await prisma.student.updateMany({ where: { id: { in: ids } }, data: { transportRouteId: rid } });
  return { moved: r.count };
};
