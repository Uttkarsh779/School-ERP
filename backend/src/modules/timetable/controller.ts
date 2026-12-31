import type { Response } from "express";
import type { CustomRequest } from "../../middleware/auth";
import { findStaffByUserId } from "../staff/service";
import { isClassTeacherOfSection } from "../classSections/service";
import { getStudentByUserId } from "../students/service";
import { getAllocatedStaffId } from "../subjects/service";
import {
  copyTimetableDay,
  deleteTimetableSlot,
  getTimetableSettings,
  listTimetableForClass,
  listTimetableForStaff,
  updateTimetableSettings,
  upsertTimetableSlot,
} from "./service";
import { isSchoolWide } from "../../config/permissions";
import { sendError } from "../../utils/publicError";

// SUPER_ADMIN/ADMIN see any class; TEACHER only their own class; STUDENT only their
// own class.
const canViewClassTimetable = async (req: CustomRequest, classSectionId: number): Promise<boolean> => {
  const role = req.user?.role;
  if (isSchoolWide(role)) return true;
  if (!req.user) return false;

  if (role === "TEACHER") {
    const staff = await findStaffByUserId(req.user.id);
    return !!staff && (await isClassTeacherOfSection(staff.id, classSectionId));
  }
  if (role === "STUDENT") {
    const student = await getStudentByUserId(req.user.id);
    return student?.classSectionId === classSectionId;
  }
  return false;
};

export const getClassTimetable = async (req: CustomRequest, res: Response): Promise<void> => {
  const classSectionId = Number(req.query.classSectionId);
  if (!classSectionId) {
    res.status(400).json({ success: false, message: "classSectionId query param is required" });
    return;
  }
  if (!(await canViewClassTimetable(req, classSectionId))) {
    res.status(403).json({ success: false, message: "Forbidden" });
    return;
  }
  const slots = await listTimetableForClass(classSectionId);
  res.status(200).json({ success: true, data: slots });
};

export const getMyTimetable = async (req: CustomRequest, res: Response): Promise<void> => {
  const staff = await findStaffByUserId(req.user!.id);
  if (!staff) {
    res.status(200).json({ success: true, data: [] });
    return;
  }
  const slots = await listTimetableForStaff(staff.id);
  res.status(200).json({ success: true, data: slots });
};

export const postTimetableSlot = async (req: CustomRequest, res: Response): Promise<void> => {
  const { classSectionId, dayOfWeek, periodNumber, subjectId, staffId, room } = req.body;
  if (!classSectionId || !dayOfWeek || !periodNumber) {
    res
      .status(400)
      .json({ success: false, message: "classSectionId, dayOfWeek and periodNumber are required" });
    return;
  }

  try {
    const slot = await upsertTimetableSlot({
      classSectionId: Number(classSectionId),
      dayOfWeek: Number(dayOfWeek),
      periodNumber: Number(periodNumber),
      subjectId: subjectId ? Number(subjectId) : null,
      staffId: staffId ? Number(staffId) : null,
      room: room || null,
    });

    // Marks-entry rights come from the subject allocation, not the timetable — so flag
    // (without blocking: substitutions are legitimate) a period whose teacher differs.
    let warning: string | undefined;
    if (subjectId && staffId) {
      const allocated = await getAllocatedStaffId(Number(subjectId));
      if (allocated === null) {
        warning = "This subject has no allocated teacher yet, so nobody can enter its marks. Allocate a teacher in the Subjects panel.";
      } else if (allocated !== Number(staffId)) {
        warning =
          "This period's teacher isn't the subject's allocated teacher. Saved as a substitution — marks for this subject can still only be entered by the allocated teacher.";
      }
    }
    res.status(200).json({ success: true, data: slot, ...(warning ? { warning } : {}) });
  } catch (err: any) {
    sendError(res, err, "Failed to save timetable slot");
  }
};

export const deleteSlot = async (req: CustomRequest, res: Response): Promise<void> => {
  await deleteTimetableSlot(Number(req.params.id));
  res.status(200).json({ success: true, message: "Slot cleared" });
};

export const postCopyDay = async (req: CustomRequest, res: Response): Promise<void> => {
  const classSectionId = Number(req.body?.classSectionId);
  const sourceDay = Number(req.body?.sourceDay);
  const targetDays = Array.isArray(req.body?.targetDays) ? req.body.targetDays.map(Number) : [];

  if (!classSectionId || !sourceDay || sourceDay < 1 || sourceDay > 6 || targetDays.length === 0) {
    res.status(400).json({ success: false, message: "classSectionId, sourceDay, and targetDays are required" });
    return;
  }

  try {
    const result = await copyTimetableDay({ classSectionId, sourceDay, targetDays });
    res.status(200).json({ success: true, data: result });
  } catch (err: any) {
    sendError(res, err, "Failed to copy day schedule");
  }
};

export const getSettings = async (_req: CustomRequest, res: Response): Promise<void> => {
  res.status(200).json({ success: true, data: await getTimetableSettings() });
};

export const patchSettings = async (req: CustomRequest, res: Response): Promise<void> => {
  const data = await updateTimetableSettings(req.body?.periodsPerDay);
  res.status(200).json({ success: true, data });
};
