import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";
import type { Actor } from "./profileEditService";

// School houses. The Super Admin, Admin and Principal keep the list in Settings and can put a
// whole class (or any set of students) into a house at once; the office and class teachers
// (when allowed to edit) can also set one student's house from their profile.

const COLOR = /^#[0-9a-fA-F]{6}$/;

export const listHouses = async (includeInactive = false) => {
  const houses = await prisma.house.findMany({
    where: includeInactive ? undefined : { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: { _count: { select: { students: { where: { isActive: true } } } } },
  });
  return houses.map((h: any) => ({ id: h.id, name: h.name, color: h.color, isActive: h.isActive, sortOrder: h.sortOrder, studentCount: h._count.students }));
};

const cleanHouse = (body: { name?: unknown; color?: unknown; sortOrder?: unknown; isActive?: unknown }, partial: boolean) => {
  const data: any = {};
  if (body.name !== undefined || !partial) {
    const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
    if (name.length < 2 || name.length > 40) throw httpError(400, "House name should be 2–40 characters");
    data.name = name;
  }
  if (body.color !== undefined) {
    if (body.color !== null && body.color !== "" && !(typeof body.color === "string" && COLOR.test(body.color))) throw httpError(400, "Pick a colour");
    data.color = body.color || null;
  }
  if (body.sortOrder !== undefined) data.sortOrder = Number(body.sortOrder) || 0;
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== "boolean") throw httpError(400, "isActive must be true or false");
    data.isActive = body.isActive;
  }
  return data;
};

const nameTaken = async (name: string, exceptId?: number) =>
  !!(await prisma.house.findFirst({ where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) } }));

export const createHouse = async (body: any) => {
  const data = cleanHouse(body, false);
  if (await nameTaken(data.name)) throw httpError(409, `There's already a house called ${data.name}`);
  if (data.sortOrder === undefined) data.sortOrder = ((await prisma.house.aggregate({ _max: { sortOrder: true } }))._max.sortOrder ?? 0) + 1;
  return prisma.house.create({ data });
};

export const updateHouse = async (id: number, body: any) => {
  const house = await prisma.house.findUnique({ where: { id } });
  if (!house) throw httpError(404, "House not found");
  const data = cleanHouse(body, true);
  if (data.name && (await nameTaken(data.name, id))) throw httpError(409, `There's already a house called ${data.name}`);
  return prisma.house.update({ where: { id }, data });
};

// A house with students in it can't be deleted (their records would lose it): make it
// inactive, or move the students first.
export const deleteHouse = async (id: number) => {
  const house = await prisma.house.findUnique({ where: { id }, include: { _count: { select: { students: true } } } });
  if (!house) throw httpError(404, "House not found");
  if ((house as any)._count.students > 0) throw httpError(409, `${house.name} has ${(house as any)._count.students} student(s). Move them to another house first, or make it inactive.`);
  await prisma.house.delete({ where: { id } });
  return { deleted: true };
};

// Put students into a house (or take them out: houseId null). Each student's change is logged.
export const assignHouse = async (actor: Actor, body: { studentIds?: unknown; classSectionId?: unknown; houseId?: unknown; onlyWithoutHouse?: unknown }) => {
  let houseId: number | null = null;
  if (body.houseId !== null && body.houseId !== undefined && body.houseId !== "") {
    const house = await prisma.house.findUnique({ where: { id: Number(body.houseId) } });
    if (!house || !house.isActive) throw httpError(400, "Choose a house from the list");
    houseId = house.id;
  }
  const where: any = { isActive: true };
  if (Array.isArray(body.studentIds) && body.studentIds.length) where.id = { in: body.studentIds.map(Number).filter((n) => Number.isInteger(n) && n > 0) };
  else if (body.classSectionId) where.classSectionId = Number(body.classSectionId);
  else throw httpError(400, "Choose the students");
  if (body.onlyWithoutHouse === true) where.houseId = null;

  const students = await prisma.student.findMany({ where, select: { id: true, houseId: true } });
  const moving = students.filter((s: any) => s.houseId !== houseId);
  await prisma.$transaction(async (tx: any) => {
    if (moving.length) await tx.student.updateMany({ where: { id: { in: moving.map((s: any) => s.id) } }, data: { houseId } });
    if (moving.length)
      await tx.studentEditLog.createMany({
        data: moving.map((s: any) => ({ studentId: s.id, userId: actor.id, role: actor.role, source: "BULK", changes: { houseId: { old: s.houseId, new: houseId } } })),
      });
  });
  return { updated: moving.length, unchanged: students.length - moving.length };
};
