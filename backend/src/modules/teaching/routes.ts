import { Router, type Response } from "express";
import { authenticateToken, authorizeRoles, type CustomRequest } from "../../middleware/auth";
import { asyncHandler } from "../../utils/asyncHandler";
import { httpError } from "../../utils/httpError";
import { getClassRoster, getStudentOverviewForTeacher } from "./studentsService";
import { getTeacherEditForm, teacherUpdateStudent } from "../students/profileEditService";
import { getClassSheet, saveClassSheet, saveStudentDetails, studentTransportForm } from "../students/classSheetService";

// Teacher views of the students they teach ("My Students"), plus Super Admin access to /class-sheet.
const router = Router();
router.use(authenticateToken);

const idOf = (v: unknown, field: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw httpError(400, `${field} is required`);
  return n;
};

router.get(
  "/students",
  authorizeRoles(["TEACHER"]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await getClassRoster(req.user!.id, idOf(req.query.classSectionId, "classSectionId")) });
  })
);

// Class sheet: the whole class's details (Super Admin: all fields; Class Teacher: allowed fields).
router.get(
  "/class-sheet",
  authorizeRoles(["TEACHER", "SUPER_ADMIN"]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await getClassSheet({ id: req.user!.id, role: req.user!.role }, idOf(req.query.classSectionId, "classSectionId")) });
  })
);
router.put(
  "/class-sheet",
  authorizeRoles(["TEACHER", "SUPER_ADMIN"]),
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
  authorizeRoles(["TEACHER"]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const id = idOf(req.params.id, "Student id");
    const form = await getTeacherEditForm(req.user!.id, id);
    res.json({ success: true, data: { ...form, transport: await studentTransportForm(req.user!.id, id) } });
  })
);
router.patch(
  "/students/:id",
  authorizeRoles(["TEACHER"]),
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const actor = { id: req.user!.id, role: req.user!.role };
    const id = idOf(req.params.id, "Student id");
    const { transport, photoUrl, ...rest } = req.body ?? {};
    let n: number;
    if (transport !== undefined) {
      // With transport: everything (except the photo) goes through the sheet's all-or-nothing save.
      n = await saveStudentDetails(actor, id, { ...rest, transport });
      if (photoUrl !== undefined) n += Object.keys(await teacherUpdateStudent(actor, id, { photoUrl })).length;
    } else {
      n = Object.keys(await teacherUpdateStudent(actor, id, { ...rest, ...(photoUrl !== undefined ? { photoUrl } : {}) })).length;
    }
    res.json({ success: true, message: n ? `Saved ${n} change${n === 1 ? "" : "s"}` : "Nothing changed", data: { changes: n } });
  })
);

router.get(
  "/students/:id",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    res.json({ success: true, data: await getStudentOverviewForTeacher(req.user!.id, idOf(req.params.id, "Student id")) });
  })
);

export default router;
