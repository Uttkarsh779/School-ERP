import { erpApi } from "./erpApi";

interface ApiEnvelope<T> {
  success: boolean;
  message?: string;
  data: T;
}

export interface UpsertTimetableSlotInput {
  classSectionId: number;
  dayOfWeek: number;
  periodNumber: number;
  subjectId?: number | null;
  staffId?: number | null;
  room?: string | null;
}

export const timetableApi = erpApi.injectEndpoints({
  endpoints: (builder) => ({
    getTimetableSettings: builder.query<{ periodsPerDay: number }, void>({
      query: () => "timetable/settings",
      transformResponse: (res: ApiEnvelope<{ periodsPerDay: number }>) => res.data,
      providesTags: ["Timetable"],
    }),
    updateTimetableSettings: builder.mutation<{ periodsPerDay: number }, { periodsPerDay: number }>({
      query: (body) => ({ url: "timetable/settings", method: "PATCH", body }),
      transformResponse: (res: ApiEnvelope<{ periodsPerDay: number }>) => res.data,
      invalidatesTags: ["Timetable"],
    }),
    getClassTimetable: builder.query<ITimetableSlot[], { classSectionId: number }>({
      query: (params) => ({ url: "timetable", params }),
      transformResponse: (res: ApiEnvelope<ITimetableSlot[]>) => res.data,
      providesTags: ["Timetable"],
    }),
    getMyTimetable: builder.query<ITimetableSlot[], void>({
      query: () => "timetable/mine",
      transformResponse: (res: ApiEnvelope<ITimetableSlot[]>) => res.data,
      providesTags: ["Timetable"],
    }),
    // Every class's periods this session (office: print all classes / all teachers).
    getAllTimetables: builder.query<ITimetableSlot[], void>({
      query: () => "timetable/all",
      transformResponse: (res: ApiEnvelope<ITimetableSlot[]>) => res.data,
      keepUnusedDataFor: 0,
    }),
    // `warning` is set when the period's teacher isn't the subject's allocated teacher.
    upsertTimetableSlot: builder.mutation<ITimetableSlot & { warning?: string }, UpsertTimetableSlotInput>({
      query: (body) => ({ url: "timetable", method: "POST", body }),
      transformResponse: (res: ApiEnvelope<ITimetableSlot> & { warning?: string }) => ({ ...res.data, warning: res.warning }),
      invalidatesTags: ["Timetable"],
    }),
    deleteTimetableSlot: builder.mutation<void, number>({
      query: (id) => ({ url: `timetable/${id}`, method: "DELETE" }),
      invalidatesTags: ["Timetable"],
    }),
    copyTimetableDay: builder.mutation<
      { copiedCount: number; skippedCount: number; conflicts: string[] },
      { classSectionId: number; sourceDay: number; targetDays: number[] }
    >({
      query: (body) => ({ url: "timetable/copy-day", method: "POST", body }),
      transformResponse: (res: ApiEnvelope<{ copiedCount: number; skippedCount: number; conflicts: string[] }>) => res.data,
      invalidatesTags: ["Timetable"],
    }),
  }),
});

export const {
  useGetTimetableSettingsQuery,
  useUpdateTimetableSettingsMutation,
  useGetClassTimetableQuery,
  useGetMyTimetableQuery,
  useLazyGetAllTimetablesQuery,
  useUpsertTimetableSlotMutation,
  useDeleteTimetableSlotMutation,
  useCopyTimetableDayMutation,
} = timetableApi;
