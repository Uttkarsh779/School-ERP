import type { Response } from "express";
import type { CustomRequest } from "../../middleware/auth";
import { isSchoolWide } from "../../config/permissions";
import { endStudentTransport } from "./endTransportService";
import { getDailyTransport } from "./transportDailyService";
import {
  assignStudentTransport,
  createTransportRoute,
  createVehicle,
  listTransportRoutes,
  listVehicles,
  setRouteVillages,
  deleteTransportRoute,
  listStudentTrips,
  setStudentsTrip,
  updateTransportRoute,
  updateVehicle,
} from "./service";

export const getTransportRoutes = async (_req: CustomRequest, res: Response): Promise<void> => {
  const routes = await listTransportRoutes();
  res.status(200).json({ success: true, data: routes });
};

export const postTransportRoute = async (req: CustomRequest, res: Response): Promise<void> => {
  const route = await createTransportRoute(req.body ?? {});
  res.status(201).json({ success: true, data: route });
};

export const patchTransportRoute = async (req: CustomRequest, res: Response): Promise<void> => {
  const route = await updateTransportRoute(Number(req.params.id), req.body ?? {});
  res.status(200).json({ success: true, data: route });
};

export const deleteRoute = async (req: CustomRequest, res: Response): Promise<void> => {
  const r = await deleteTransportRoute(Number(req.params.id));
  res.status(200).json({ success: true, message: `Deleted ${r.routeName}`, data: r });
};

export const getStudentTrips = async (_req: CustomRequest, res: Response): Promise<void> => {
  res.status(200).json({ success: true, data: await listStudentTrips() });
};

export const patchStudentTrips = async (req: CustomRequest, res: Response): Promise<void> => {
  const r = await setStudentsTrip(req.body?.studentIds, req.body?.routeId);
  res.status(200).json({ success: true, message: `Moved ${r.moved} student${r.moved === 1 ? "" : "s"}`, data: r });
};

export const putRouteVillages = async (req: CustomRequest, res: Response): Promise<void> => {
  const route = await setRouteVillages(Number(req.params.id), req.body?.villageIds);
  res.status(200).json({ success: true, data: route });
};

export const getVehicles = async (req: CustomRequest, res: Response): Promise<void> => {
  const vehicles = await listVehicles();
  // Families and teachers need the vehicle and driver, not the owner's personal details.
  const office = isSchoolWide(req.user?.role);
  res.status(200).json({ success: true, data: office ? vehicles : vehicles.map(({ ownerName: _name, ownerContact: _contact, notes: _notes, ...v }: any) => v) });
};

export const postVehicle = async (req: CustomRequest, res: Response): Promise<void> => {
  const vehicle = await createVehicle(req.body ?? {});
  res.status(201).json({ success: true, data: vehicle });
};

export const patchVehicle = async (req: CustomRequest, res: Response): Promise<void> => {
  const vehicle = await updateVehicle(Number(req.params.id), req.body ?? {});
  res.status(200).json({ success: true, data: vehicle });
};

export const getDaily = async (req: CustomRequest, res: Response): Promise<void> => {
  res.status(200).json({ success: true, data: await getDailyTransport(req.query as Record<string, unknown>) });
};

export const patchAssignStudent = async (req: CustomRequest, res: Response): Promise<void> => {
  const { studentId, transportRouteId } = req.body;
  if (!studentId) {
    res.status(400).json({ success: false, message: "studentId is required" });
    return;
  }
  const student = await assignStudentTransport(
    Number(studentId),
    transportRouteId === undefined || transportRouteId === null ? null : Number(transportRouteId)
  );
  res.status(200).json({ success: true, data: student });
};

// The student stops using school transport (last day on the bus + how to bill that month).
export const postEndStudentTransport = async (req: CustomRequest, res: Response): Promise<void> => {
  const { lastDay, policy, reason } = req.body ?? {};
  if (!lastDay) {
    res.status(400).json({ success: false, message: "Choose the last day of transport" });
    return;
  }
  const result = await endStudentTransport({
    studentId: Number(req.params.studentId),
    lastDay: new Date(lastDay),
    policy: policy === "PRORATED" ? "PRORATED" : "FULL_MONTH",
    reason: typeof reason === "string" ? reason : undefined,
    appliedByUserId: req.user!.id,
  });
  res.status(200).json({ success: true, data: result });
};
