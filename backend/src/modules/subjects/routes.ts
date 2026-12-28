import { Router } from "express";
import { authenticateToken, authorizeRoles } from "../../middleware/auth";
import { allow, SCHOOL_WIDE } from "../../config/permissions";
import { asyncHandler } from "../../utils/asyncHandler";
import { deleteAssignedTeacher, getSubjects, patchSubject, postAssignTeacher, postSubject, removeSubject } from "./controller";

const router = Router();

router.use(authenticateToken);
router.get("/", authorizeRoles([...SCHOOL_WIDE, "TEACHER", "STUDENT"]), asyncHandler(getSubjects));
router.post("/", allow("academics.edit"), asyncHandler(postSubject));
router.patch("/:id", allow("academics.edit"), asyncHandler(patchSubject));
router.delete("/:id", allow("academics.edit"), asyncHandler(removeSubject));
router.post("/:id/teacher", allow("academics.edit"), asyncHandler(postAssignTeacher));
router.delete("/:id/teacher", allow("academics.edit"), asyncHandler(deleteAssignedTeacher));

export default router;
