import { Router, type Response } from "express";
import { authorizeRoles, type CustomRequest } from "../../middleware/auth";
import { allow } from "../../config/permissions";
import { asyncHandler } from "../../utils/asyncHandler";
import { httpError } from "../../utils/httpError";
import {
  getEditLog,
  getMyRequestState,
  listClassTeacherPermissions,
  listRequests,
  reviewRequest,
  setStudentEditPermission,
  setTeacherEditPermission,
  studentPermissionSummary,
  teacherOfferableFields,
  submitMyRequest,
  withdrawMyRequest,
} from "./profileEditService";
import { assignHouse, createHouse, deleteHouse, listHouses, updateHouse } from "./houseService";

// Houses, edit permissions, students' change requests and the change log. Mounted on the
// students router before its "/:id" routes. (Class teachers edit through /teaching.)
const router = Router();
const actorOf = (req: CustomRequest) => ({ id: req.user!.id, role: req.user!.role });
const idOf = (v: unknown) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw httpError(400, "Invalid id");
  return n;
};
const ok = (res: Response, data: unknown, message?: string) => res.json({ success: true, ...(message ? { message } : {}), data });

// Houses: names and colours are read by every staff screen; the list is kept by SA/AD/PR.
router.get("/houses", allow("students.view", "TEACHER"), asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await listHouses(req.query.includeInactive === "true"))));
router.post("/houses", allow("houses.manage"), asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await createHouse(req.body), "House added")));
router.post("/houses/assign", allow("houses.manage"), asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await assignHouse(actorOf(req), req.body ?? {}))));
router.patch("/houses/:id", allow("houses.manage"), asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await updateHouse(idOf(req.params.id), req.body ?? {}), "House saved")));
router.delete("/houses/:id", allow("houses.manage"), asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await deleteHouse(idOf(req.params.id)), "House deleted")));

// Switches: class teachers editing, students asking for changes (one, a class, or all).
router.get("/edit-permissions/teacher-fields", allow("students.permissions"), asyncHandler(async (_req: CustomRequest, res: Response) => ok(res, teacherOfferableFields())));
router.get("/edit-permissions/teachers", allow("students.permissions"), asyncHandler(async (_req: CustomRequest, res: Response) => ok(res, await listClassTeacherPermissions())));
router.patch("/edit-permissions/teachers", allow("students.permissions"), asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await setTeacherEditPermission(req.body ?? {}))));
router.get("/edit-permissions/students", allow("students.permissions"), asyncHandler(async (_req: CustomRequest, res: Response) => ok(res, await studentPermissionSummary())));
router.patch("/edit-permissions/students", allow("students.permissions"), asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await setStudentEditPermission(req.body ?? {}))));

// The student's own change request.
router.get("/me/profile-request", authorizeRoles(["STUDENT"]), asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await getMyRequestState(req.user!.id))));
router.post("/me/profile-request", authorizeRoles(["STUDENT"]), asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await submitMyRequest(req.user!.id, req.body ?? {}), "Sent for approval")));
router.delete("/me/profile-request", authorizeRoles(["STUDENT"]), asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await withdrawMyRequest(req.user!.id), "Request withdrawn")));

// Reviewing requests: the office, or a class teacher with editing turned on (own classes only).
router.get("/profile-requests", allow("students.permissions", "TEACHER"), asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await listRequests(actorOf(req), req.query))));
router.post("/profile-requests/:id/review", allow("students.permissions", "TEACHER"), asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await reviewRequest(actorOf(req), idOf(req.params.id), req.body ?? {}))));

// Who changed what on a student's record.
router.get("/:id/edit-log", allow("students.view"), asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await getEditLog(idOf(req.params.id)))));

export default router;
