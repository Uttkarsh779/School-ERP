import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";

// Transport zones: places with the same fee are one zone, "Zone 3 (₹500)". Numbers are given
// once and never change. Each zone has a hidden "Others (Zone N)" entry: a student whose place
// isn't on the list is put there, so they're billed the zone's fee, and their own place name is
// kept on their transport record (otherPlace). Two zones can have the same fee after a fee
// change; they're kept apart, not joined.

export const othersName = (zoneNumber: number) => `Others (Zone ${zoneNumber})`;
export const zoneLabel = (z: { number: number; monthlyFee: unknown }) => `Zone ${z.number} (₹${Number(z.monthlyFee)})`;

// What to call the place a student comes from: their own place name if they're under "Others".
export const placeName = (a: { otherPlace?: string | null; village?: { name: string } | null } | null | undefined) =>
  a ? a.otherPlace || a.village?.name || null : null;

// The zone a fee belongs to: the lowest-numbered zone with that fee, else a new zone (with its
// Others entry, billed from `effectiveDate`).
export const zoneForFee = async (tx: any, fee: number, effectiveDate: Date) => {
  const found = await tx.transportZone.findFirst({ where: { monthlyFee: fee }, orderBy: { number: "asc" } });
  if (found) return found;
  const last = await tx.transportZone.findFirst({ orderBy: { number: "desc" }, select: { number: true } });
  const number = (last?.number ?? 0) + 1;
  const zone = await tx.transportZone.create({ data: { number, monthlyFee: fee } });
  await tx.transportVillage.create({
    data: {
      name: othersName(number),
      monthlyFee: fee,
      isActive: true,
      isOther: true,
      zoneId: zone.id,
      feeHistory: { create: { monthlyFee: fee, effectiveDate } },
    },
  });
  return zone;
};

export const listZones = async () => {
  const [zones, counts] = await Promise.all([
    prisma.transportZone.findMany({
      orderBy: { number: "asc" },
      include: { villages: { select: { id: true, name: true, isOther: true, isActive: true }, orderBy: { name: "asc" } } },
    }),
    prisma.studentTransportAssignment.groupBy({ by: ["villageId"], where: { status: "ACTIVE", student: { isActive: true } }, _count: { _all: true } }),
  ]);
  const studentsAt = new Map<number, number>(counts.map((c: any) => [c.villageId, c._count._all]));
  return zones.map((z: any) => {
    const others = z.villages.find((v: any) => v.isOther) ?? null;
    const listed = z.villages.filter((v: any) => !v.isOther);
    return {
      id: z.id,
      number: z.number,
      label: zoneLabel(z),
      monthlyFee: Number(z.monthlyFee),
      othersVillageId: others?.id ?? null,
      villages: listed.map((v: any) => ({ id: v.id, name: v.name, isActive: v.isActive, students: studentsAt.get(v.id) ?? 0 })),
      students: listed.reduce((t: number, v: any) => t + (studentsAt.get(v.id) ?? 0), 0),
      otherStudents: others ? studentsAt.get(others.id) ?? 0 : 0,
    };
  });
};

// Dropdown entries for picking a student's place: the listed places, then one "Other place"
// entry per zone. Picking an Other entry needs the place name as well.
export const villageOptions = async () => {
  const villages = await prisma.transportVillage.findMany({
    where: { isActive: true },
    include: { zone: { select: { number: true } } },
    orderBy: { name: "asc" },
  });
  const listed = villages.filter((v: any) => !v.isOther);
  const others = villages.filter((v: any) => v.isOther).sort((a: any, b: any) => (a.zone?.number ?? 0) - (b.zone?.number ?? 0));
  return [...listed, ...others].map((v: any) => ({
    id: v.id,
    name: v.isOther ? `Other place — Zone ${v.zone?.number} (₹${Number(v.monthlyFee)})` : v.name,
    monthlyFee: Number(v.monthlyFee),
    isOther: !!v.isOther,
    zoneNumber: v.zone?.number ?? null,
  }));
};

// The place name for a student put under a zone's Others entry. It must be given, and it can't be
// a place already on the list (that place should be picked instead).
export const cleanOtherPlace = async (village: { isOther?: boolean } | null, raw: unknown): Promise<string | null> => {
  if (!village?.isOther) return null;
  const name = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2) throw httpError(400, "Write the name of the student's place (it isn't on the list)");
  if (name.length > 80) throw httpError(400, "The place name is too long");
  const listed = await prisma.transportVillage.findFirst({ where: { isOther: false, name: { equals: name, mode: "insensitive" } }, select: { name: true } });
  if (listed) throw httpError(400, `"${listed.name}" is on the list. Pick it instead of Other place.`);
  return name;
};

// ---------- Fee changes for many places at once ----------

type Scope = "ALL" | "ZONES" | "VILLAGES";
type Mode = "AMOUNT" | "PERCENT" | "SET";
export type FeeChangeInput = { scope: Scope; zoneIds?: number[]; villageIds?: number[]; mode: Mode; value: number; effectiveDate: Date };

const round10 = (n: number) => Math.round(n / 10) * 10;

export const cleanFeeChange = (body: any): FeeChangeInput => {
  const scope = String(body?.scope ?? "") as Scope;
  if (!["ALL", "ZONES", "VILLAGES"].includes(scope)) throw httpError(400, "Choose what to change: all zones, some zones or some places");
  const mode = String(body?.mode ?? "") as Mode;
  if (!["AMOUNT", "PERCENT", "SET"].includes(mode)) throw httpError(400, "Choose rupees, percent or a new fee");
  const value = Number(body?.value);
  if (!Number.isFinite(value) || (mode === "SET" ? value < 0 : value === 0)) throw httpError(400, mode === "SET" ? "Enter the new fee" : "Enter how much to change the fee by");
  if (mode === "PERCENT" && Math.abs(value) > 200) throw httpError(400, "That percent is too large");
  const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : []);
  const zoneIds = ids(body?.zoneIds), villageIds = ids(body?.villageIds);
  if (scope === "ZONES" && !zoneIds.length) throw httpError(400, "Tick at least one zone");
  if (scope === "VILLAGES" && !villageIds.length) throw httpError(400, "Tick at least one place");
  const effectiveDate = new Date(body?.effectiveDate);
  if (!body?.effectiveDate || Number.isNaN(effectiveDate.getTime())) throw httpError(400, "Pick the date the new fee starts");
  return { scope, zoneIds, villageIds, mode, value, effectiveDate };
};

const newFee = (old: number, mode: Mode, value: number) => {
  const fee = mode === "SET" ? round10(value) : round10(mode === "AMOUNT" ? old + value : old * (1 + value / 100));
  return Math.max(0, fee);
};

// The newest fee set for a place (it may start later), which a change builds on.
const latestFee = (v: any) => Number(v.feeHistory?.[0]?.monthlyFee ?? v.monthlyFee);

const planFeeChange = async (input: FeeChangeInput) => {
  const villages = await prisma.transportVillage.findMany({
    include: { zone: true, feeHistory: { orderBy: { effectiveDate: "desc" }, take: 1 } },
    orderBy: { name: "asc" },
  });
  const zones = await prisma.transportZone.findMany({ orderBy: { number: "asc" } });

  // Whole zones (with their Others entry) move together and stay the same zone.
  const zoneRows = input.scope === "VILLAGES" ? [] : zones.filter((z: any) => input.scope === "ALL" || input.zoneIds!.includes(z.id));
  if (input.scope === "ZONES" && zoneRows.length !== input.zoneIds!.length) throw httpError(400, "Some of those zones don't exist");
  const zonePlans = zoneRows.map((z: any) => {
    const members = villages.filter((v: any) => v.zoneId === z.id);
    return { zone: z, oldFee: Number(z.monthlyFee), newFee: newFee(Number(z.monthlyFee), input.mode, input.value), members };
  });

  // Chosen places change on their own and move to the zone of their new fee.
  const placeRows = input.scope === "VILLAGES" ? villages.filter((v: any) => input.villageIds!.includes(v.id)) : [];
  if (input.scope === "VILLAGES") {
    if (placeRows.length !== input.villageIds!.length) throw httpError(400, "Some of those places don't exist");
    if (placeRows.some((v: any) => v.isOther)) throw httpError(400, "An Others entry follows its zone's fee: change the zone instead");
  }
  const placePlans = placeRows.map((v: any) => ({ village: v, oldFee: latestFee(v), newFee: newFee(latestFee(v), input.mode, input.value) }));
  return { zonePlans, placePlans, zones };
};

// Transport already billed on or after the start month for students at these places: those
// bills stay as they are, so the office is told before applying.
const billedAfter = async (villageIds: number[], from: Date) => {
  if (!villageIds.length) return 0;
  const head = await prisma.feeHead.findFirst({ where: { code: "TRANSPORT" }, select: { id: true } });
  if (!head) return 0;
  const students = await prisma.studentTransportAssignment.findMany({ where: { villageId: { in: villageIds } }, select: { studentId: true }, distinct: ["studentId"] });
  if (!students.length) return 0;
  const y = from.getFullYear(), m = from.getMonth() + 1;
  const charges = await prisma.feeCharge.findMany({
    where: {
      studentId: { in: students.map((s: any) => s.studentId) },
      feeHeadId: head.id,
      status: { notIn: ["CANCELLED", "VOID"] },
      OR: [{ billingYear: { gt: y } }, { billingYear: y, billingMonth: { gte: m } }],
    },
    select: { studentId: true },
    distinct: ["studentId"],
  });
  return charges.length;
};

export const previewFeeChange = async (body: any) => {
  const input = cleanFeeChange(body);
  const { zonePlans, placePlans, zones } = await planFeeChange(input);
  const rows = [
    ...zonePlans.map((p) => ({
      kind: "ZONE" as const,
      id: p.zone.id,
      name: `Zone ${p.zone.number}`,
      places: p.members.filter((v: any) => !v.isOther).map((v: any) => v.name),
      oldFee: p.oldFee,
      newFee: p.newFee,
      newZone: null as string | null,
    })),
    ...placePlans.map((p) => {
      const target = zones.find((z: any) => Number(z.monthlyFee) === p.newFee);
      return {
        kind: "VILLAGE" as const,
        id: p.village.id,
        name: p.village.name,
        places: [] as string[],
        oldFee: p.oldFee,
        newFee: p.newFee,
        newZone: p.newFee === p.oldFee ? null : target ? `Zone ${target.number}` : "a new zone",
      };
    }),
  ];
  const affected = [...zonePlans.flatMap((p) => p.members.map((v: any) => v.id)), ...placePlans.map((p) => p.village.id)];
  return { rows, effectiveDate: input.effectiveDate, alreadyBilled: await billedAfter(affected, input.effectiveDate) };
};

export const applyFeeChange = async (body: any) => {
  const input = cleanFeeChange(body);
  const { zonePlans, placePlans } = await planFeeChange(input);
  const startsNow = input.effectiveDate <= new Date();
  let places = 0;

  await prisma.$transaction(
    async (tx: any) => {
      const setFee = async (villageId: number, fee: number, data: Record<string, unknown> = {}) => {
        await tx.villageFeeHistory.create({ data: { villageId, monthlyFee: fee, effectiveDate: input.effectiveDate } });
        await tx.transportVillage.update({ where: { id: villageId }, data: { ...(startsNow ? { monthlyFee: fee } : {}), ...data } });
      };
      for (const p of zonePlans) {
        if (p.newFee === p.oldFee) continue;
        await tx.transportZone.update({ where: { id: p.zone.id }, data: { monthlyFee: p.newFee } });
        for (const v of p.members) await setFee(v.id, p.newFee);
        places += p.members.filter((v: any) => !v.isOther).length;
      }
      for (const p of placePlans) {
        if (p.newFee === p.oldFee) continue;
        const zone = await zoneForFee(tx, p.newFee, input.effectiveDate);
        await setFee(p.village.id, p.newFee, { zoneId: zone.id });
        places += 1;
      }
    },
    { timeout: 120_000, maxWait: 15_000 }
  );
  return { places, message: places ? `New fee set for ${places} place${places === 1 ? "" : "s"}` : "Nothing changed: the fees are already those amounts" };
};
