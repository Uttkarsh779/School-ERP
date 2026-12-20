import { Router, type Response } from "express";
import type { NextFunction } from "express";
import { authenticateToken, authorizeRoles, type CustomRequest } from "../../middleware/auth";
import { can } from "../../config/permissions";
import { prisma } from "../../config/prisma";
import { asyncHandler } from "../../utils/asyncHandler";
import { assign, getDay, mine, report } from "./service";

// Daily substitution: the office and Principal arrange cover, and so do teachers the Super Admin
// has ticked "Substitution in-charge" on the Staff page; every teacher sees their own cover.
const router = Router();
router.use(authenticateToken);

router.get(
  "/mine",
  authorizeRoles(["TEACHER", "SUPER_ADMIN", "ADMIN", "PRINCIPAL", "ACCOUNTANT"]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await mine(req.user!) });
  })
);

const STAFF_ROLES = ["TEACHER", "SUPER_ADMIN", "ADMIN", "PRINCIPAL", "ACCOUNTANT"];

// May this login arrange cover? The office roles with the permission, or an active ticked teacher.
const canArrange = async (user: { id: number; role: string }) => {
  if (can(user.role, "substitution")) return true;
  if (user.role !== "TEACHER") return false;
  const staff = await prisma.staff.findUnique({ where: { userId: user.id }, select: { isActive: true, isSubstitutionInCharge: true } });
  return !!staff?.isActive && staff.isSubstitutionInCharge;
};

router.get(
  "/access",
  authorizeRoles(STAFF_ROLES),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: { canArrange: await canArrange(req.user!) } });
  })
);

router.use(
  authorizeRoles(STAFF_ROLES),
  asyncHandler(async (req: CustomRequest, _res: Response, next: NextFunction) => {
    if (!(await canArrange(req.user!))) {
      _res.status(403).json({ success: false, message: "Only the office, the Principal or the substitution in-charge can arrange cover" });
      return;
    }
    next();
  })
);
router.get(
  "/day",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await getDay(req.query.date, req.query.extra) });
  })
);
router.put(
  "/",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const r = await assign(req.user!, req.body ?? {});
    res.json({ success: true, message: "cleared" in r ? "Cover removed" : "Cover saved", data: r });
  })
);
router.get(
  "/report",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await report(req.query.month) });
  })
);

export default router;
