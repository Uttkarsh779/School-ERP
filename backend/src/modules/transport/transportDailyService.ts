import { tripLabel } from "./service";
import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";

// Daily transport report (morning pick-up), built from that day's class attendance.
//   Transport students on a day = students on roll with a village assignment running that day
//   (the first batch of assignments, entered at onboarding, counts from before its start: see `onboarded`).
//   A student's trip = their own route (Student.transportRouteId), else their village's trip
//   (TransportVillage.routeId). A trip (TransportRoute) belongs to a vehicle.
//   "Came" = PRESENT or LATE in class attendance; ABSENT / LEAVE / not marked are counted apart.
//   Transport dues = what is still unpaid on Transport Fee charges (the opening "Previous Dues"
//   bill is one lump and isn't split by fee, so it isn't counted here).

export type Tally = { students: number; came: number; late: number; absent: number; leave: number; notMarked: number; dues: number; duesStudents: number };
const emptyTally = (): Tally => ({ students: 0, came: 0, late: 0, absent: 0, leave: 0, notMarked: 0, dues: 0, duesStudents: 0 });
const r2 = (v: number) => Math.round(v * 100) / 100;

type Status = "PRESENT" | "LATE" | "ABSENT" | "LEAVE" | "NOT_MARKED";
const addTo = (t: Tally, status: Status, dues: number) => {
  t.students += 1;
  if (status === "PRESENT" || status === "LATE") t.came += 1;
  if (status === "LATE") t.late += 1;
  if (status === "ABSENT") t.absent += 1;
  if (status === "LEAVE") t.leave += 1;
  if (status === "NOT_MARKED") t.notMarked += 1;
  if (dues > 0) {
    t.dues = r2(t.dues + dues);
    t.duesStudents += 1;
  }
};

const toInt = (v: unknown) => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n !== 0 ? n : null; // -1 = "none" (no vehicle / no trip)
};

// Today in India as YYYY-MM-DD.
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

export const getDailyTransport = async (query: Record<string, unknown>) => {
  const date = typeof query.date === "string" && query.date ? query.date : istToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw httpError(400, "Choose a valid date");
  const dayStart = new Date(`${date}T00:00:00.000Z`);
  const dayEnd = new Date(`${date}T23:59:59.999Z`);
  const f = {
    vehicleType: typeof query.vehicleType === "string" && query.vehicleType ? query.vehicleType : null,
    vehicleId: toInt(query.vehicleId),
    routeId: toInt(query.routeId),
    villageId: toInt(query.villageId),
    classSectionId: toInt(query.classSectionId),
  };

  // The transport records entered when the school came onto this system all start on one day
  // (1 Jan 2027) though those students were already riding: those count before that day too.
  const first = await prisma.studentTransportAssignment.aggregate({ _min: { startDate: true } });
  const onboarded = first._min.startDate ? new Date(first._min.startDate.getTime() + 86_400_000 - 1) : null;

  const [vehicles, routes, villages, assignments, transportHead] = await Promise.all([
    prisma.vehicle.findMany({ orderBy: [{ vehicleType: "asc" }, { vehicleNo: "asc" }] }),
    prisma.transportRoute.findMany({ include: { vehicle: { select: { vehicleNo: true, vehicleType: true } } }, orderBy: [{ tripNo: "asc" }, { routeName: "asc" }] }),
    prisma.transportVillage.findMany({ orderBy: [{ stopOrder: "asc" }, { name: "asc" }] }),
    prisma.studentTransportAssignment.findMany({
      where: {
        AND: [
          { OR: [{ startDate: { lte: dayEnd } }, ...(onboarded ? [{ startDate: { lte: onboarded } }] : [])] },
          { OR: [{ endDate: null }, { endDate: { gte: dayStart } }] },
        ],
        student: { isActive: true },
        // a discontinued assignment with no end date isn't running
        NOT: { AND: [{ status: "DISCONTINUED" }, { endDate: null }] },
      },
      orderBy: { startDate: "desc" },
      include: {
        student: {
          select: {
            id: true, name: true, rollNo: true, admissionNo: true, classSectionId: true, transportRouteId: true,
            fatherName: true, fatherContact: true, motherContact: true, contactNumber: true,
            classSection: { select: { id: true, className: true, section: true } },
          },
        },
      },
    }),
    prisma.feeHead.findFirst({ where: { code: "TRANSPORT" }, select: { id: true } }),
  ]);

  const vehicleById = new Map<number, any>((vehicles as any[]).map((v) => [v.id, v]));
  const routeById = new Map<number, any>((routes as any[]).map((r) => [r.id, r]));
  const villageById = new Map<number, any>((villages as any[]).map((v) => [v.id, v]));

  // One running assignment per student (the latest).
  const byStudent = new Map<number, (typeof assignments)[number]>();
  for (const a of assignments) if (!byStudent.has(a.studentId)) byStudent.set(a.studentId, a);
  const studentIds = [...byStudent.keys()];

  const [attendance, dueCharges, classesMarked] = await Promise.all([
    studentIds.length ? prisma.attendance.findMany({ where: { studentId: { in: studentIds }, date: dayStart }, select: { studentId: true, status: true } }) : [],
    studentIds.length && transportHead
      ? prisma.feeCharge.findMany({
          where: { studentId: { in: studentIds }, feeHeadId: transportHead.id, status: { in: ["UNPAID", "PARTIALLY_PAID"] } },
          select: { studentId: true, baseAmount: true, discountAmount: true, paidAmount: true },
        })
      : [],
    prisma.attendance.groupBy({ by: ["classSectionId"], where: { date: dayStart } }),
  ]);
  const statusOf = new Map<number, Status>(attendance.map((a) => [a.studentId, a.status as Status]));
  const duesOf = new Map<number, number>();
  for (const c of dueCharges) {
    const owed = Math.max(0, Number(c.baseAmount) - Number(c.discountAmount) - Number(c.paidAmount));
    duesOf.set(c.studentId, r2((duesOf.get(c.studentId) ?? 0) + owed));
  }
  const markedClassIds = new Set(classesMarked.map((c) => c.classSectionId));

  type Row = {
    studentId: number; name: string; rollNo: string; admissionNo: string; classSectionId: number; className: string; section: string;
    fatherName: string | null; phone: string | null; villageId: number; villageName: string; groupName: string;
    routeId: number | null; routeName: string | null; vehicleId: number | null; vehicleNo: string | null; vehicleType: string | null;
    status: Status; dues: number; classMarked: boolean;
  };
  const rows: Row[] = [];
  const mismatches: Array<{ studentId: number; name: string; className: string; section: string; villageName: string; studentRoute: string; villageRoute: string }> = [];
  for (const a of byStudent.values()) {
    const s = a.student;
    const village = villageById.get(a.villageId);
    const ownRoute = s.transportRouteId ? routeById.get(s.transportRouteId) ?? null : null;
    const villageRoute = village?.routeId ? routeById.get(village.routeId) ?? null : null;
    const route = ownRoute ?? villageRoute;
    if (ownRoute && villageRoute && ownRoute.id !== villageRoute.id) {
      mismatches.push({
        studentId: s.id, name: s.name, className: s.classSection?.className ?? "", section: s.classSection?.section ?? "",
        villageName: village?.name ?? "", studentRoute: tripLabel(ownRoute), villageRoute: tripLabel(villageRoute),
      });
    }
    const vehicle = route?.vehicleId ? vehicleById.get(route.vehicleId) ?? null : null;
    const classMarked = markedClassIds.has(s.classSectionId);
    rows.push({
      studentId: s.id, name: s.name, rollNo: s.rollNo, admissionNo: s.admissionNo, classSectionId: s.classSectionId,
      className: s.classSection?.className ?? "", section: s.classSection?.section ?? "",
      fatherName: s.fatherName ?? null, phone: s.fatherContact || s.contactNumber || s.motherContact || null,
      // A student under a zone's Others entry shows their own place; counts group them as Others.
      villageId: a.villageId, villageName: a.otherPlace || village?.name || "—", groupName: village?.name ?? "—",
      routeId: route?.id ?? null, routeName: route?.routeName ?? null,
      vehicleId: vehicle?.id ?? null, vehicleNo: vehicle?.vehicleNo ?? null, vehicleType: vehicle?.vehicleType ?? null,
      status: statusOf.get(s.id) ?? "NOT_MARKED", dues: duesOf.get(s.id) ?? 0, classMarked,
    });
  }

  // Filters (-1 means "none": no vehicle / no trip).
  const shown = rows.filter(
    (r) =>
      (!f.vehicleType || (f.vehicleType === "-" ? !r.vehicleType : r.vehicleType === f.vehicleType)) &&
      (!f.vehicleId || (f.vehicleId === -1 ? r.vehicleId === null : r.vehicleId === f.vehicleId)) &&
      (!f.routeId || (f.routeId === -1 ? r.routeId === null : r.routeId === f.routeId)) &&
      (!f.villageId || r.villageId === f.villageId) &&
      (!f.classSectionId || r.classSectionId === f.classSectionId)
  );

  // Vehicle -> trip -> village.
  type VillageOut = { id: number; name: string; stopOrder: number | null; tally: Tally };
  type TripOut = { id: number | null; routeName: string; tripNo: number | null; startTime: string | null; tally: Tally; villages: Map<number, VillageOut> };
  type VehicleOut = {
    id: number | null; vehicleNo: string | null; vehicleType: string | null; model: string | null; capacity: number | null;
    driverName: string | null; driverContact: string | null; tally: Tally; trips: Map<string, TripOut>;
  };
  const vehicleGroups = new Map<string, VehicleOut>();
  const typeGroups = new Map<string, { type: string; vehicleIds: Set<number>; tally: Tally }>();
  const villageFlat = new Map<number, { id: number; name: string; routeName: string | null; vehicleNo: string | null; tally: Tally }>();
  const classFlat = new Map<number, { id: number; className: string; section: string; marked: boolean; tally: Tally }>();
  const total = emptyTally();

  for (const r of shown) {
    addTo(total, r.status, r.dues);
    const vKey = r.vehicleId ? `v${r.vehicleId}` : "none";
    if (!vehicleGroups.has(vKey)) {
      const v = r.vehicleId ? vehicleById.get(r.vehicleId)! : null;
      vehicleGroups.set(vKey, {
        id: v?.id ?? null, vehicleNo: v?.vehicleNo ?? null, vehicleType: v?.vehicleType ?? null, model: v?.model ?? null,
        capacity: v?.capacity ?? null, driverName: v?.driverName ?? null, driverContact: v?.driverContact ?? null,
        tally: emptyTally(), trips: new Map(),
      });
    }
    const vg = vehicleGroups.get(vKey)!;
    addTo(vg.tally, r.status, r.dues);
    const tKey = r.routeId ? `r${r.routeId}` : "none";
    if (!vg.trips.has(tKey)) {
      const rt = r.routeId ? routeById.get(r.routeId)! : null;
      vg.trips.set(tKey, { id: rt?.id ?? null, routeName: rt?.routeName ?? "No trip set", tripNo: rt?.tripNo ?? null, startTime: rt?.startTime ?? null, tally: emptyTally(), villages: new Map() });
    }
    const tg = vg.trips.get(tKey)!;
    addTo(tg.tally, r.status, r.dues);
    if (!tg.villages.has(r.villageId)) tg.villages.set(r.villageId, { id: r.villageId, name: r.groupName, stopOrder: villageById.get(r.villageId)?.stopOrder ?? null, tally: emptyTally() });
    addTo(tg.villages.get(r.villageId)!.tally, r.status, r.dues);

    const type = r.vehicleType || "No vehicle type";
    if (!typeGroups.has(type)) typeGroups.set(type, { type, vehicleIds: new Set(), tally: emptyTally() });
    const tyg = typeGroups.get(type)!;
    if (r.vehicleId) tyg.vehicleIds.add(r.vehicleId);
    addTo(tyg.tally, r.status, r.dues);

    if (!villageFlat.has(r.villageId)) villageFlat.set(r.villageId, { id: r.villageId, name: r.groupName, routeName: r.routeName, vehicleNo: r.vehicleNo, tally: emptyTally() });
    addTo(villageFlat.get(r.villageId)!.tally, r.status, r.dues);

    if (!classFlat.has(r.classSectionId)) classFlat.set(r.classSectionId, { id: r.classSectionId, className: r.className, section: r.section, marked: r.classMarked, tally: emptyTally() });
    addTo(classFlat.get(r.classSectionId)!.tally, r.status, r.dues);
  }

  const byStop = (a: VillageOut, b: VillageOut) => (a.stopOrder ?? 999) - (b.stopOrder ?? 999) || a.name.localeCompare(b.name);
  const vehiclesOut = [...vehicleGroups.values()]
    .sort((a, b) => (a.id === null ? 1 : b.id === null ? -1 : 0) || (a.vehicleType ?? "").localeCompare(b.vehicleType ?? "") || (a.vehicleNo ?? "").localeCompare(b.vehicleNo ?? ""))
    .map((v) => ({
      ...v,
      trips: [...v.trips.values()]
        .sort((a, b) => (a.id === null ? 1 : b.id === null ? -1 : 0) || (a.tripNo ?? 99) - (b.tripNo ?? 99) || a.routeName.localeCompare(b.routeName, undefined, { numeric: true }))
        .map((t) => ({
          ...t,
          // Seats: each trip carries its own load, so compare each trip with the vehicle's seats.
          overCapacity: v.capacity ? t.tally.students > v.capacity : false,
          overCapacityToday: v.capacity ? t.tally.came > v.capacity : false,
          villages: [...t.villages.values()].sort(byStop),
        })),
    }));

  // Absent / on leave, plus anyone left unmarked in a class whose attendance was taken.
  // Classes that haven't taken attendance yet are counted, not listed.
  const absentees = shown
    .filter((r) => r.status === "ABSENT" || r.status === "LEAVE" || (r.status === "NOT_MARKED" && r.classMarked))
    .sort((a, b) => (a.vehicleNo ?? "~").localeCompare(b.vehicleNo ?? "~") || (a.routeName ?? "~").localeCompare(b.routeName ?? "~", undefined, { numeric: true }) || a.villageName.localeCompare(b.villageName) || a.name.localeCompare(b.name))
    .map(({ studentId, name, rollNo, admissionNo, className, section, fatherName, phone, villageName, routeName, vehicleNo, status, classMarked }) => ({
      studentId, name, rollNo, admissionNo, className, section, fatherName, phone, villageName, routeName, vehicleNo, status, classMarked,
    }));

  // Data to fix: villages with students but no trip; trips with no vehicle; students on a route
  // with no running village assignment (they aren't billed for transport).
  // Others entries have no trip of their own: those students ride the trip set on their record.
  const villagesWithoutTrip = [...villageFlat.values()].filter((v) => !villageById.get(v.id)?.routeId && !villageById.get(v.id)?.isOther).map((v) => ({ id: v.id, name: v.name, students: v.tally.students }));
  const tripsWithoutVehicle = routes.filter((r) => r.isActive && !r.vehicleId).map((r) => ({ id: r.id, routeName: r.routeName }));
  const routeOnly = await prisma.student.findMany({
    where: { isActive: true, transportRouteId: { not: null }, id: { notIn: studentIds.length ? studentIds : [0] } },
    select: { id: true, name: true, admissionNo: true, transportRoute: { select: { routeName: true } }, classSection: { select: { className: true, section: true } } },
    orderBy: { name: "asc" },
  });

  const typesInUse = [...new Set(vehicles.map((v) => v.vehicleType).filter(Boolean) as string[])].sort();
  const classOptions = await prisma.classSection.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.classSectionId))] } },
    select: { id: true, className: true, section: true },
  });

  return {
    date,
    isToday: date === istToday(),
    attendance: {
      classesWithTransport: new Set(shown.map((r) => r.classSectionId)).size,
      classesMarked: new Set(shown.filter((r) => r.classMarked).map((r) => r.classSectionId)).size,
      // transport students whose class hasn't taken attendance yet
      waiting: shown.filter((r) => !r.classMarked).length,
    },
    total,
    seats: vehiclesOut.reduce((t, v) => t + (v.id && v.capacity ? v.capacity : 0), 0),
    vehicles: vehiclesOut,
    types: [...typeGroups.values()].map((t) => ({ type: t.type, vehicles: t.vehicleIds.size, tally: t.tally })).sort((a, b) => a.type.localeCompare(b.type)),
    villages: [...villageFlat.values()].sort((a, b) => b.tally.students - a.tally.students || a.name.localeCompare(b.name)),
    classes: [...classFlat.values()],
    absentees,
    issues: {
      routeMismatch: f.villageId || f.classSectionId || f.vehicleId || f.routeId || f.vehicleType ? mismatches.filter((m) => shown.some((r) => r.studentId === m.studentId)) : mismatches,
      villagesWithoutTrip,
      tripsWithoutVehicle,
      onRouteWithoutVillage: routeOnly.map((s) => ({ id: s.id, name: s.name, admissionNo: s.admissionNo, routeName: s.transportRoute?.routeName ?? "", className: s.classSection?.className ?? "", section: s.classSection?.section ?? "" })),
    },
    options: {
      vehicleTypes: typesInUse,
      vehicles: vehicles.map((v) => ({ id: v.id, vehicleNo: v.vehicleNo, vehicleType: v.vehicleType })),
      routes: routes.map((r) => ({ id: r.id, routeName: r.routeName, vehicleId: r.vehicleId, tripNo: r.tripNo })),
      villages: [...new Map(rows.map((r) => [r.villageId, { id: r.villageId, name: r.groupName }])).values()].sort((a, b) => a.name.localeCompare(b.name)),
      classes: classOptions,
    },
  };
};
