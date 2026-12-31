import { erpApi } from "./erpApi";

interface ApiEnvelope<T> {
  success: boolean;
  message?: string;
  data: T;
}

export interface CreateStaffInput {
  email?: string;
  password?: string;
  name: string;
  qualifications?: string;
  contact?: string;
  staffCategory?: string;
  // HR details (see StaffDetailsFields): strings, null clears a field.
  [detail: string]: string | boolean | null | undefined;
}

export const staffApi = erpApi.injectEndpoints({
  endpoints: (builder) => ({
    getStaffList: builder.query<IStaff[], void>({
      query: () => "staff",
      transformResponse: (res: ApiEnvelope<IStaff[]>) => res.data,
      providesTags: ["Staff"],
    }),
    getStaffById: builder.query<IStaff, number>({
      query: (id) => `staff/${id}`,
      transformResponse: (res: ApiEnvelope<IStaff>) => res.data,
      providesTags: ["Staff"],
    }),
    createStaff: builder.mutation<IStaff, CreateStaffInput>({
      query: (body) => ({ url: "staff", method: "POST", body }),
      transformResponse: (res: ApiEnvelope<IStaff>) => res.data,
      invalidatesTags: ["Staff"],
    }),
    updateStaff: builder.mutation<IStaff, { id: number; details: Partial<CreateStaffInput> }>({
      query: ({ id, details }) => ({ url: `staff/${id}`, method: "PATCH", body: details }),
      transformResponse: (res: ApiEnvelope<IStaff>) => res.data,
      invalidatesTags: ["Staff"],
    }),
    resetStaffPassword: builder.mutation<{ email: string }, { id: number; password: string }>({
      query: ({ id, password }) => ({ url: `staff/${id}/reset-password`, method: "POST", body: { password } }),
      transformResponse: (res: ApiEnvelope<{ email: string }>) => res.data,
    }),
    setStaffActive: builder.mutation<void, { id: number; isActive: boolean }>({
      query: ({ id, isActive }) => ({ url: `staff/${id}/active`, method: "PATCH", body: { isActive } }),
      invalidatesTags: ["Staff"],
    }),
  }),
});

export const TEACHING_STAFF_CATEGORIES = new Set([
  "TEACHER",
  "PRINCIPAL",
  "VICE_PRINCIPAL",
  "COORDINATOR",
  "ACADEMIC_HEAD",
]);

/** Active teaching staff eligible for class-teacher, subject-teacher, and timetable assignment. */
export const isTeachingStaff = (staff: Pick<IStaff, "staffCategory" | "isActive">) =>
  staff.isActive !== false && TEACHING_STAFF_CATEGORIES.has((staff.staffCategory || "TEACHER").toUpperCase());

export const {
  useGetStaffListQuery,
  useGetStaffByIdQuery,
  useCreateStaffMutation,
  useUpdateStaffMutation,
  useSetStaffActiveMutation,
  useResetStaffPasswordMutation,
} = staffApi;
