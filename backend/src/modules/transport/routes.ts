import { Router } from "express";
import { authenticateToken } from "../../middleware/auth";
import { allow } from "../../config/permissions";
import { asyncHandler } from "../../utils/asyncHandler";
import {
  getDaily,
  getTransportRoutes,
  getVehicles,
  patchAssignStudent,
  patchTransportRoute,
  deleteRoute,
  getStudentTrips,
  patchStudentTrips,
  patchVehicle,
  postEndStudentTransport,
  postTransportRoute,
  postVehicle,
  putRouteVillages,
} from "./controller";

const router = Router();

router.use(authenticateToken);

// Read access — every authenticated role (a student/parent needs to see which
// route/vehicle their child is on). Changes are the office's.
router.get("/routes", asyncHandler(getTransportRoutes));
router.get("/vehicles", asyncHandler(getVehicles));

// Daily transport report (who came by which vehicle / trip / village), from class attendance.
router.get("/daily", allow("transport.view"), asyncHandler(getDaily));

router.post("/routes", allow("transport.edit"), asyncHandler(postTransportRoute));
router.patch("/routes/:id", allow("transport.edit"), asyncHandler(patchTransportRoute));
router.delete("/routes/:id", allow("transport.edit"), asyncHandler(deleteRoute));
router.put("/routes/:id/villages", allow("transport.edit"), asyncHandler(putRouteVillages));

router.post("/vehicles", allow("transport.edit"), asyncHandler(postVehicle));
router.patch("/vehicles/:id", allow("transport.edit"), asyncHandler(patchVehicle));

router.get("/student-trips", allow("transport.view"), asyncHandler(getStudentTrips));
router.patch("/student-trips", allow("transport.edit"), asyncHandler(patchStudentTrips));
router.patch("/assign-student", allow("transport.edit"), asyncHandler(patchAssignStudent));
router.post("/students/:studentId/end", allow("transport.edit"), asyncHandler(postEndStudentTransport));

export default router;
