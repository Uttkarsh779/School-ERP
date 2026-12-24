import { erpApi } from "./erpApi";

interface ApiEnvelope<T> {
  success: boolean;
  message?: string;
  data: T;
}

export interface CreateTransportRouteInput {
  routeName: string;
  stops?: string | null;
  vehicleId?: number | null;
  tripNo?: number | null;
  startTime?: string | null;
  isActive?: boolean;
}

export interface UpdateTransportRouteInput extends Partial<CreateTransportRouteInput> {
  id: number;
}

export interface CreateVehicleInput {
  vehicleNo: string;
  vehicleType?: string | null;
  model?: string | null;
  driverName?: string | null;
  driverContact?: string | null;
  ownerName?: string | null;
  ownerContact?: string | null;
  capacity?: number | null;
  notes?: string | null;
  isActive?: boolean;
}

export interface UpdateVehicleInput extends Partial<CreateVehicleInput> {
  id: number;
}

// Students on transport with their village's trip and their own trip (GET /transport/student-trips).
export interface StudentTripRow {
  id: number;
  name: string;
  admissionNo: string;
  rollNo: number | null;
  classSectionId: number | null;
  className: string;
  section: string;
  villageId: number;
  place: string;
  villageTripId: number | null;
  ownTripId: number | null;
}
export interface StudentTrips {
  rows: StudentTripRow[];
  trips: Array<{ id: number; name: string; isActive: boolean }>;
}

// Daily transport report (GET /transport/daily).
export interface TransportTally {
  students: number;
  came: number;
  late: number;
  absent: number;
  leave: number;
  notMarked: number;
  dues: number;
  duesStudents: number;
}
export interface DailyTransportFilters {
  date?: string;
  vehicleType?: string;
  vehicleId?: number;
  routeId?: number;
  villageId?: number;
  classSectionId?: number;
}
export interface DailyTransport {
  date: string;
  isToday: boolean;
  attendance: { classesWithTransport: number; classesMarked: number; waiting: number };
  total: TransportTally;
  seats: number;
  vehicles: Array<{
    id: number | null;
    vehicleNo: string | null;
    vehicleType: string | null;
    model: string | null;
    capacity: number | null;
    driverName: string | null;
    driverContact: string | null;
    tally: TransportTally;
    trips: Array<{
      id: number | null;
      routeName: string;
      tripNo: number | null;
      startTime: string | null;
      tally: TransportTally;
      overCapacity: boolean;
      overCapacityToday: boolean;
      villages: Array<{ id: number; name: string; stopOrder: number | null; tally: TransportTally }>;
    }>;
  }>;
  types: Array<{ type: string; vehicles: number; tally: TransportTally }>;
  villages: Array<{ id: number; name: string; routeName: string | null; vehicleNo: string | null; tally: TransportTally }>;
  classes: Array<{ id: number; className: string; section: string; marked: boolean; tally: TransportTally }>;
  absentees: Array<{
    studentId: number;
    name: string;
    rollNo: string;
    admissionNo: string;
    className: string;
    section: string;
    fatherName: string | null;
    phone: string | null;
    villageName: string;
    routeName: string | null;
    vehicleNo: string | null;
    status: "ABSENT" | "LEAVE" | "NOT_MARKED";
    classMarked: boolean;
  }>;
  issues: {
    routeMismatch: Array<{ studentId: number; name: string; className: string; section: string; villageName: string; studentRoute: string; villageRoute: string }>;
    villagesWithoutTrip: Array<{ id: number; name: string; students: number }>;
    tripsWithoutVehicle: Array<{ id: number; routeName: string }>;
    onRouteWithoutVillage: Array<{ id: number; name: string; admissionNo: string; routeName: string; className: string; section: string }>;
  };
  options: {
    vehicleTypes: string[];
    vehicles: Array<{ id: number; vehicleNo: string; vehicleType: string | null }>;
    routes: Array<{ id: number; routeName: string; vehicleId: number | null; tripNo: number | null }>;
    villages: Array<{ id: number; name: string }>;
    classes: Array<{ id: number; className: string; section: string }>;
  };
}

export interface AssignStudentTransportInput {
  studentId: number;
  transportRouteId: number | null;
}

export interface TransportVillage {
  id: number;
  name: string;
  monthlyFee: number;
  isActive: boolean;
  routeId?: number | null;
  stopOrder?: number | null;
  feeHistory?: { id: number; monthlyFee: number; effectiveDate: string }[];
  // A zone's "Others (Zone N)" entry, for students whose place isn't on the list.
  isOther?: boolean;
  zoneId?: number | null;
  zone?: { id: number; number: number; monthlyFee: number } | null;
}

export interface TransportZone {
  id: number;
  number: number;
  label: string;
  monthlyFee: number;
  othersVillageId: number | null;
  villages: { id: number; name: string; isActive: boolean; students: number }[];
  students: number;
  otherStudents: number;
}

// A dropdown entry for a student's place: a listed place, or a zone's "Other place" entry.
export interface TransportPlaceOption {
  id: number;
  name: string;
  monthlyFee: number;
  isOther: boolean;
  zoneNumber: number | null;
}

export interface TransportFeeChangeInput {
  scope: "ALL" | "ZONES" | "VILLAGES";
  zoneIds?: number[];
  villageIds?: number[];
  mode: "AMOUNT" | "PERCENT" | "SET";
  value: number;
  effectiveDate: string;
}

export interface TransportFeeChangePreview {
  rows: { kind: "ZONE" | "VILLAGE"; id: number; name: string; places: string[]; oldFee: number; newFee: number; newZone: string | null }[];
  effectiveDate: string;
  alreadyBilled: number;
}

export interface TransportAssignment {
  id: number;
  studentId: number;
  student: { id: number; name: string; admissionNo: string; classSection: { className: string; section: string } };
  village: { name: string; monthlyFee: number; isOther?: boolean };
  otherPlace?: string | null;
  startDate: string;
  endDate?: string | null;
  status: "ACTIVE" | "DISCONTINUED";
  policy: "FULL_MONTH" | "PRORATED" | "NEXT_PERIOD";
}

export interface AssignStudentVillageInput {
  studentId: number;
  villageId: number;
  startDate: string;
  policy?: "FULL_MONTH" | "PRORATED" | "NEXT_PERIOD";
  otherPlace?: string;
}

// Result of ending a student's transport: unpaid transport bills after the end are waived;
// alreadyPaid is money already paid for those months (refund or keep as credit).
export interface EndTransportResult {
  lastDay: string;
  endedAssignments: number;
  waivedTotal: number;
  waived: Array<{ month: number; year: number; amount: number }>;
  alreadyPaid: number;
}

// Tag name "Transport" is referenced here as a plain string — the integration
// pass wires it into erpApi's tagTypes list. Until then, "Transport" isn't yet
// part of erpApi's declared TagTypes union, so the tag arrays below are cast
// through `any` (runtime behavior is unaffected — RTK Query tags are plain
// strings) to keep this file type-checking cleanly in isolation.
export const transportApi = erpApi.injectEndpoints({
  endpoints: (builder) => ({
    getTransportRoutes: builder.query<ITransportRoute[], void>({
      query: () => "transport/routes",
      transformResponse: (res: ApiEnvelope<ITransportRoute[]>) => res.data,
      providesTags: ["Transport"],
    }),
    createTransportRoute: builder.mutation<ITransportRoute, CreateTransportRouteInput>({
      query: (body) => ({ url: "transport/routes", method: "POST", body }),
      transformResponse: (res: ApiEnvelope<ITransportRoute>) => res.data,
      invalidatesTags: ["Transport"],
    }),
    updateTransportRoute: builder.mutation<ITransportRoute, UpdateTransportRouteInput>({
      query: ({ id, ...body }) => ({ url: `transport/routes/${id}`, method: "PATCH", body }),
      transformResponse: (res: ApiEnvelope<ITransportRoute>) => res.data,
      invalidatesTags: ["Transport"],
    }),
    getStudentTrips: builder.query<StudentTrips, void>({
      query: () => "transport/student-trips",
      transformResponse: (res: ApiEnvelope<StudentTrips>) => res.data,
      providesTags: ["Transport", "Student"],
    }),
    setStudentsTrip: builder.mutation<{ moved: number }, { studentIds: number[]; routeId: number | null }>({
      query: (body) => ({ url: "transport/student-trips", method: "PATCH", body }),
      transformResponse: (res: ApiEnvelope<{ moved: number }>) => res.data,
      invalidatesTags: ["Transport", "Student"],
    }),
    deleteTransportRoute: builder.mutation<unknown, number>({
      query: (id) => ({ url: `transport/routes/${id}`, method: "DELETE" }),
      invalidatesTags: ["Transport", "Student"],
    }),
    setRouteVillages: builder.mutation<ITransportRoute, { id: number; villageIds: number[] }>({
      query: ({ id, villageIds }) => ({ url: `transport/routes/${id}/villages`, method: "PUT", body: { villageIds } }),
      transformResponse: (res: ApiEnvelope<ITransportRoute>) => res.data,
      invalidatesTags: ["Transport"],
    }),
    getDailyTransport: builder.query<DailyTransport, DailyTransportFilters>({
      query: (params) => ({ url: "transport/daily", params }),
      transformResponse: (res: ApiEnvelope<DailyTransport>) => res.data,
      providesTags: ["Transport", "Attendance"],
    }),
    getVehicles: builder.query<IVehicle[], void>({
      query: () => "transport/vehicles",
      transformResponse: (res: ApiEnvelope<IVehicle[]>) => res.data,
      providesTags: ["Transport"],
    }),
    createVehicle: builder.mutation<IVehicle, CreateVehicleInput>({
      query: (body) => ({ url: "transport/vehicles", method: "POST", body }),
      transformResponse: (res: ApiEnvelope<IVehicle>) => res.data,
      invalidatesTags: ["Transport"],
    }),
    updateVehicle: builder.mutation<IVehicle, UpdateVehicleInput>({
      query: ({ id, ...body }) => ({ url: `transport/vehicles/${id}`, method: "PATCH", body }),
      transformResponse: (res: ApiEnvelope<IVehicle>) => res.data,
      invalidatesTags: ["Transport"],
    }),
    assignStudentTransport: builder.mutation<IStudent, AssignStudentTransportInput>({
      query: (body) => ({ url: "transport/assign-student", method: "PATCH", body }),
      transformResponse: (res: ApiEnvelope<IStudent>) => res.data,
      invalidatesTags: ["Transport", "Student"],
    }),
    getVillages: builder.query<TransportVillage[], { includeInactive?: boolean } | void>({
      query: (params) => ({
        url: "transport/villages",
        params: params ? { includeInactive: params.includeInactive } : undefined,
      }),
      transformResponse: (res: ApiEnvelope<TransportVillage[]>) => res.data,
      providesTags: ["Transport"],
    }),
    createVillage: builder.mutation<TransportVillage, { name: string; monthlyFee: number }>({
      query: (body) => ({ url: "transport/villages", method: "POST", body }),
      transformResponse: (res: ApiEnvelope<TransportVillage>) => res.data,
      invalidatesTags: ["Transport"],
    }),
    updateVillageFee: builder.mutation<TransportVillage, { id: number; monthlyFee: number; effectiveDate?: string }>({
      query: ({ id, ...body }) => ({ url: `transport/villages/${id}/fee`, method: "PUT", body }),
      transformResponse: (res: ApiEnvelope<TransportVillage>) => res.data,
      invalidatesTags: ["Transport"],
    }),
    renameVillage: builder.mutation<TransportVillage, { id: number; name: string }>({
      query: ({ id, name }) => ({ url: `transport/villages/${id}/name`, method: "PATCH", body: { name } }),
      transformResponse: (res: ApiEnvelope<TransportVillage>) => res.data,
      invalidatesTags: ["Transport", "Student"],
    }),
    setVillageStatus: builder.mutation<TransportVillage, { id: number; isActive: boolean }>({
      query: ({ id, isActive }) => ({ url: `transport/villages/${id}/status`, method: "PATCH", body: { isActive } }),
      transformResponse: (res: ApiEnvelope<TransportVillage>) => res.data,
      invalidatesTags: ["Transport"],
    }),
    deleteVillage: builder.mutation<unknown, number>({
      query: (id) => ({ url: `transport/villages/${id}`, method: "DELETE" }),
      invalidatesTags: ["Transport"],
    }),
    getTransportZones: builder.query<TransportZone[], void>({
      query: () => "transport/zones",
      transformResponse: (res: ApiEnvelope<TransportZone[]>) => res.data,
      providesTags: ["Transport"],
    }),
    getTransportPlaceOptions: builder.query<TransportPlaceOption[], void>({
      query: () => "transport/place-options",
      transformResponse: (res: ApiEnvelope<TransportPlaceOption[]>) => res.data,
      providesTags: ["Transport"],
    }),
    previewTransportFeeChange: builder.mutation<TransportFeeChangePreview, TransportFeeChangeInput>({
      query: (body) => ({ url: "transport/fee-change/preview", method: "POST", body }),
      transformResponse: (res: ApiEnvelope<TransportFeeChangePreview>) => res.data,
    }),
    applyTransportFeeChange: builder.mutation<{ places: number; message: string }, TransportFeeChangeInput>({
      query: (body) => ({ url: "transport/fee-change", method: "POST", body }),
      transformResponse: (res: ApiEnvelope<{ places: number; message: string }>) => res.data,
      invalidatesTags: ["Transport", "Student"],
    }),
    getTransportAssignments: builder.query<TransportAssignment[], void>({
      query: () => "transport/assignments",
      transformResponse: (res: ApiEnvelope<TransportAssignment[]>) => res.data,
      providesTags: ["Transport"],
    }),
    deleteTransportAssignment: builder.mutation<unknown, number>({
      query: (id) => ({ url: `transport/assignments/${id}`, method: "DELETE" }),
      invalidatesTags: ["Transport", "Student"],
    }),
    assignStudentVillage: builder.mutation<any, AssignStudentVillageInput>({
      query: (body) => ({ url: "transport/assignments", method: "POST", body }),
      transformResponse: (res: ApiEnvelope<any>) => res.data,
      invalidatesTags: ["Transport", "Student"],
    }),
    // The student stops using transport; billing stops after the last day.
    endStudentTransport: builder.mutation<EndTransportResult, { studentId: number; lastDay: string; policy: "FULL_MONTH" | "PRORATED"; reason?: string }>({
      query: ({ studentId, ...body }) => ({ url: `transport/students/${studentId}/end`, method: "POST", body }),
      transformResponse: (res: ApiEnvelope<EndTransportResult>) => res.data,
      invalidatesTags: ["Transport", "Student", "Fee"],
    }),
  }),
});

export const {
  useGetTransportRoutesQuery,
  useCreateTransportRouteMutation,
  useUpdateTransportRouteMutation,
  useSetRouteVillagesMutation,
  useDeleteTransportRouteMutation,
  useGetStudentTripsQuery,
  useSetStudentsTripMutation,
  useRenameVillageMutation,
  useGetDailyTransportQuery,
  useGetVehiclesQuery,
  useCreateVehicleMutation,
  useUpdateVehicleMutation,
  useAssignStudentTransportMutation,
  useGetVillagesQuery,
  useCreateVillageMutation,
  useUpdateVillageFeeMutation,
  useSetVillageStatusMutation,
  useDeleteVillageMutation,
  useGetTransportAssignmentsQuery,
  useGetTransportZonesQuery,
  useGetTransportPlaceOptionsQuery,
  usePreviewTransportFeeChangeMutation,
  useApplyTransportFeeChangeMutation,
  useDeleteTransportAssignmentMutation,
  useAssignStudentVillageMutation,
  useEndStudentTransportMutation,
} = transportApi;
