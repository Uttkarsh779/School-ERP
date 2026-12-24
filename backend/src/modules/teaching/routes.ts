import { Router, type Response } from "express";
import { authenticateToken, authorizeRoles, type CustomRequest } from "../../middleware/auth";
import { asyncHandler } from "../../utils/asyncHandler";
import { httpError } from "../../utils/httpError";
import { getClassRoster, getStudentOverviewForTeacher } from "./studentsService";
import { getTeacherEditForm, teacherUpdateStudent } from "../students/profileEditService";
import { getClassSheet, saveClassSheet } from "../students/classSheetService";

// Teacher-only views of the students they teach ("My Students").
const router = Router();
router.use(authenticateToken, authorizeRoles(["TEACHER"]));

const idOf = (v: unknown, field: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw httpError(400, `${field} is required`);
  return n;
};

router.get(
  "/students",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await getClassRoster(req.user!.id, idOf(req.query.classSectionId, "classSectionId")) });
  })
);

// Class sheet: the whole class's details the office allowed, edited and saved at once.
router.get(
  "/class-sheet",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await getClassSheet(req.user!.id, idOf(req.query.classSectionId, "classSectionId")) });
  })
);
router.put(
  "/class-sheet",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await saveClassSheet({ id: req.user!.id, role: req.user!.role }, idOf(req.body?.classSectionId, "classSectionId"), req.body ?? {});
    // Problems on some rows: nothing saved; the sheet marks those rows.
    if (!result.saved) return res.status(422).json({ success: false, message: result.message, data: { errors: result.errors } });
    res.json({ success: true, message: result.message, data: result });
  })
);

// Class teachers with editing turned on: the edit form and saving it (own class only).
router.get(
  "/students/:id/edit",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await getTeacherEditForm(req.user!.id, idOf(req.params.id, "Student id")) });
  })
);
router.patch(
  "/students/:id",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const changes = await teacherUpdateStudent({ id: req.user!.id, role: req.user!.role }, idOf(req.params.id, "Student id"), req.body ?? {});
    const n = Object.keys(changes).length;
    res.json({ success: true, message: n ? `Saved ${n} change${n === 1 ? "" : "s"}` : "Nothing changed", data: { changed: Object.keys(changes) } });
  })
);

router.get(
  "/students/:id",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await getStudentOverviewForTeacher(req.user!.id, idOf(req.params.id, "Student id")) });
  })
);

export default router;
