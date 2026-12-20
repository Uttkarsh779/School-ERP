import { Router, type Response } from "express";
import { authenticateToken, authorizeRoles, type CustomRequest } from "../../middleware/auth";
import { allow } from "../../config/permissions";
import { asyncHandler } from "../../utils/asyncHandler";
import { httpError } from "../../utils/httpError";
import { prisma } from "../../config/prisma";
import { getBalances, getDay, getMonth, getMyMonth, getPersonMonth, listLeaveTypes, saveDay } from "./service";

// Staff attendance. The office (and Principal) keep the register; every staff member can
// see their own month and leave balance.
const router = Router();
router.use(authenticateToken);

const STAFF_ROLES = ["SUPER_ADMIN", "ADMIN", "PRINCIPAL", "ACCOUNTANT", "TEACHER"];

const idParam = (v: unknown) => {
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0) throw httpError(400, "Invalid id");
  return id;
};

router.get(
  "/leave-types",
  authorizeRoles(STAFF_ROLES),
  asyncHandler(async (_req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await listLeaveTypes() });
  })
);
router.get(
  "/me",
  authorizeRoles(STAFF_ROLES),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await getMyMonth(req.user!, req.query.month) });
  })
);
router.get(
  "/me/balances",
  authorizeRoles(STAFF_ROLES),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const staff = await prisma.staff.findUnique({ where: { userId: req.user!.id }, select: { id: true } });
    res.json({ success: true, data: staff ? await getBalances(staff.id) : [] });
  })
);

router.get(
  "/day",
  allow("staffAttendance"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await getDay(req.query.date) });
  })
);
router.put(
  "/day",
  allow("staffAttendance"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const r = await saveDay(req.user!, req.body);
    res.json({ success: true, message: `Saved ${r.saved}${r.cleared ? `, cleared ${r.cleared}` : ""}`, data: r });
  })
);
router.get(
  "/month",
  allow("staffAttendance"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await getMonth(req.query.month) });
  })
);
router.get(
  "/person/:staffId",
  allow("staffAttendance"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await getPersonMonth(idParam(req.params.staffId), req.query.month) });
  })
);
router.get(
  "/balances/:staffId",
  allow("leaves.manage"),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await getBalances(idParam(req.params.staffId)) });
  })
);

export default router;
