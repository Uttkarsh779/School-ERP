import { prisma } from "../../config/prisma";
import type { Role } from "../../generated/prisma/enums";

export const findUserByEmail = (email: string) =>
  prisma.user.findUnique({ where: { email } });

export const createUser = (data: {
  email: string;
  passwordHash: string;
  role: Role;
  name: string;
}) => prisma.user.create({ data });

// Staff can sign in with their mobile number as well as their email: the number on their staff
// record, 10 digits (a leading +91 or 0 is ignored). Only when exactly one staff member has it.
export const findStaffUserByMobile = async (identifier: string) => {
  const raw = String(identifier ?? "").trim();
  if (!/^[+\d][\d\s-]*$/.test(raw)) return null;
  let d = raw.replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (!/^[6-9]\d{9}$/.test(d)) return null;
  const staff = await prisma.staff.findMany({ where: { contact: d }, include: { user: true }, take: 2 });
  return staff.length === 1 ? staff[0] : null;
};
