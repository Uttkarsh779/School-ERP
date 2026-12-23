import { erpApi } from "./erpApi";

// Houses, who may edit student details, students' change requests and the change log.
interface ApiEnvelope<T> {
  success: boolean;
  message?: string;
  data: T;
}

export interface House {
  id: number;
  name: string;
  color: string | null;
  isActive: boolean;
  sortOrder: number;
  studentCount: number;
}

export interface FieldChange {
  field: string;
  label: string;
  old: string | number | null;
  new: string | number | null;
}

export interface ProfileRequest {
  id: number;
  status: "PENDING" | "APPROVED" | "REJECTED" | "WITHDRAWN";
  createdAt: string;
  reviewedAt: string | null;
  reviewNote: string | null;
  changes: FieldChange[];
  student?: { id: number; name: string; rollNo: string; admissionNo: string; classSection: string | null; classSectionId: number };
}

export interface MyRequestState {
  canEditProfile: boolean;
  fields: Array<{ field: string; label: string }>;
  pending: ProfileRequest | null;
  lastDecision: ProfileRequest | null;
}

export interface TeacherPermissionRow {
  staffId: number;
  name: string;
  canEditStudents: boolean;
  classes: string[];
}

export interface StudentPermissionRow {
  classSectionId: number;
  className: string;
  section: string;
  total: number;
  allowed: number;
}

export interface TeacherEditForm {
  student: { id: number; name: string; rollNo: string; admissionNo: string; classSection: string };
  values: Record<string, string | number | null>;
  idsOnFile: { aadharNumber: string | null; apaarId: string | null };
  houses: Array<{ id: number; name: string; color: string | null }>;
}

export interface EditLogEntry {
  id: number;
  at: string;
  by: string;
  role: string;
  source: "OFFICE" | "CLASS_TEACHER" | "STUDENT_REQUEST" | "BULK";
  changes: FieldChange[];
}

const data = <T,>(res: ApiEnvelope<T>) => res.data;

export const studentEditApi = erpApi.injectEndpoints({
  endpoints: (builder) => ({
    getHouses: builder.query<House[], { includeInactive?: boolean } | void>({
      query: (args) => ({ url: "students/houses", params: args && args.includeInactive ? { includeInactive: "true" } : undefined }),
      transformResponse: data<House[]>,
      providesTags: ["Student"],
    }),
    createHouse: builder.mutation<House, { name: string; color?: string | null }>({
      query: (body) => ({ url: "students/houses", method: "POST", body }),
      invalidatesTags: ["Student"],
    }),
    updateHouse: builder.mutation<House, { id: number; name?: string; color?: string | null; isActive?: boolean; sortOrder?: number }>({
      query: ({ id, ...body }) => ({ url: `students/houses/${id}`, method: "PATCH", body }),
      invalidatesTags: ["Student"],
    }),
    deleteHouse: builder.mutation<{ deleted: boolean }, number>({
      query: (id) => ({ url: `students/houses/${id}`, method: "DELETE" }),
      invalidatesTags: ["Student"],
    }),
    assignHouse: builder.mutation<{ updated: number; unchanged: number }, { studentIds?: number[]; classSectionId?: number; houseId: number | null; onlyWithoutHouse?: boolean }>({
      query: (body) => ({ url: "students/houses/assign", method: "POST", body }),
      transformResponse: data<{ updated: number; unchanged: number }>,
      invalidatesTags: ["Student"],
    }),

    getTeacherEditPermissions: builder.query<TeacherPermissionRow[], void>({
      query: () => "students/edit-permissions/teachers",
      transformResponse: data<TeacherPermissionRow[]>,
      providesTags: ["Staff"],
    }),
    setTeacherEditPermission: builder.mutation<{ updated: number }, { staffIds?: number[]; allClassTeachers?: boolean; allowed: boolean }>({
      query: (body) => ({ url: "students/edit-permissions/teachers", method: "PATCH", body }),
      transformResponse: data<{ updated: number }>,
      invalidatesTags: ["Staff", "Student"],
    }),
    getStudentEditPermissions: builder.query<StudentPermissionRow[], void>({
      query: () => "students/edit-permissions/students",
      transformResponse: data<StudentPermissionRow[]>,
      providesTags: ["Student"],
    }),
    setStudentEditPermission: builder.mutation<{ updated: number }, { studentIds?: number[]; classSectionId?: number; all?: boolean; allowed: boolean }>({
      query: (body) => ({ url: "students/edit-permissions/students", method: "PATCH", body }),
      transformResponse: data<{ updated: number }>,
      invalidatesTags: ["Student"],
    }),

    getMyProfileRequest: builder.query<MyRequestState, void>({
      query: () => "students/me/profile-request",
      transformResponse: data<MyRequestState>,
      providesTags: ["Student"],
    }),
    submitMyProfileRequest: builder.mutation<ProfileRequest, Record<string, string | null>>({
      query: (body) => ({ url: "students/me/profile-request", method: "POST", body }),
      invalidatesTags: ["Student"],
    }),
    withdrawMyProfileRequest: builder.mutation<unknown, void>({
      query: () => ({ url: "students/me/profile-request", method: "DELETE" }),
      invalidatesTags: ["Student"],
    }),
    getProfileRequests: builder.query<ProfileRequest[], { status?: string; classSectionId?: number } | void>({
      query: (params) => ({ url: "students/profile-requests", params: params ?? undefined }),
      transformResponse: data<ProfileRequest[]>,
      providesTags: ["Student"],
    }),
    reviewProfileRequest: builder.mutation<ProfileRequest, { id: number; approve: boolean; note?: string }>({
      query: ({ id, ...body }) => ({ url: `students/profile-requests/${id}/review`, method: "POST", body }),
      invalidatesTags: ["Student"],
    }),

    getStudentEditLog: builder.query<EditLogEntry[], number>({
      query: (id) => `students/${id}/edit-log`,
      transformResponse: data<EditLogEntry[]>,
      providesTags: ["Student"],
    }),

    getTeacherEditForm: builder.query<TeacherEditForm, number>({
      query: (id) => `teaching/students/${id}/edit`,
      transformResponse: data<TeacherEditForm>,
      providesTags: ["Student"],
    }),
    teacherUpdateStudent: builder.mutation<{ message?: string; data: { changed: string[] } }, { id: number } & Record<string, string | number | null>>({
      query: ({ id, ...body }) => ({ url: `teaching/students/${id}`, method: "PATCH", body }),
      invalidatesTags: ["Student"],
    }),
  }),
});

export const {
  useGetHousesQuery,
  useCreateHouseMutation,
  useUpdateHouseMutation,
  useDeleteHouseMutation,
  useAssignHouseMutation,
  useGetTeacherEditPermissionsQuery,
  useSetTeacherEditPermissionMutation,
  useGetStudentEditPermissionsQuery,
  useSetStudentEditPermissionMutation,
  useGetMyProfileRequestQuery,
  useSubmitMyProfileRequestMutation,
  useWithdrawMyProfileRequestMutation,
  useGetProfileRequestsQuery,
  useReviewProfileRequestMutation,
  useGetStudentEditLogQuery,
  useGetTeacherEditFormQuery,
  useTeacherUpdateStudentMutation,
} = studentEditApi;
