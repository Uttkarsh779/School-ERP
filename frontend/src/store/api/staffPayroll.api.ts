import { erpApi } from "./erpApi";
import { saveFile } from "./download";

// Staff attendance (/api/staff-attendance), payroll (/api/payroll) and daily substitution
// (/api/substitution). Rules and payroll are the Super Admin's; the register is the office's.
interface Envelope<T> {
  success: boolean;
  message?: string;
  data: T;
}
const unwrap = <T,>(res: Envelope<T>) => res.data;

export type DayStatus = "PRESENT" | "LATE" | "HALF_DAY" | "ABSENT" | "LEAVE" | "DUTY";
export const DAY_STATUS: Record<DayStatus, { label: string; code: string; tone: "success" | "warning" | "danger" | "info" | "neutral" | "primary" }> = {
  PRESENT: { label: "Present", code: "P", tone: "success" },
  LATE: { label: "Late", code: "L", tone: "warning" },
  HALF_DAY: { label: "Half day", code: "HD", tone: "warning" },
  ABSENT: { label: "Absent", code: "A", tone: "danger" },
  LEAVE: { label: "Leave", code: "LV", tone: "info" },
  DUTY: { label: "On duty", code: "D", tone: "primary" },
};
export const STATUS_ORDER: DayStatus[] = ["PRESENT", "LATE", "HALF_DAY", "ABSENT", "LEAVE", "DUTY"];

export const CATEGORY_LABEL: Record<string, string> = {
  TEACHER: "Teacher",
  PRINCIPAL: "Principal",
  VICE_PRINCIPAL: "Vice Principal",
  ACADEMIC_HEAD: "Academic Head",
  COORDINATOR: "Coordinator",
  GUARD: "Guard",
  DRIVER: "Driver",
  CLEANING_STAFF: "Cleaning staff",
  HOUSEKEEPING_STAFF: "Housekeeping",
  SECURITY_STAFF: "Security",
  OFFICE_STAFF: "Office staff",
  ADMIN_STAFF: "Admin staff",
  ACCOUNTANT: "Accountant",
  SUPPORT_STAFF: "Support staff",
  OTHER: "Other",
};

export interface LeaveTypeLite {
  id: number;
  code: string;
  name: string;
  daysPerYear: number | null;
  isPaid: boolean;
  maxAtOnce: number | null;
}
export interface LeaveType extends LeaveTypeLite {
  isActive: boolean;
  order: number;
}
export interface LeaveBalance {
  id: number;
  code: string;
  name: string;
  quota: number;
  used: number;
  left: number;
}

export interface DayRecord {
  status: DayStatus;
  leaveTypeId: number | null;
  leaveType: { id: number; code: string; name: string } | null;
  inTime: string | null;
  outTime: string | null;
  lateFine: boolean;
  note: string | null;
  leaveRequestId: number | null;
}
export interface RegisterDay {
  date: string;
  off: string | null;
  locked: boolean;
  staff: Array<{
    id: number;
    name: string;
    employeeCode: string | null;
    category: string;
    record: DayRecord | null;
    approvedLeave: { id: number; reason: string; leaveType: { id: number; code: string; name: string } | null } | null;
  }>;
}
export interface DayEntry {
  staffId: number;
  status: DayStatus | null;
  leaveTypeId?: number | null;
  inTime?: string | null;
  outTime?: string | null;
  lateFine?: boolean;
  note?: string | null;
}

export interface MonthSummary {
  workingDays: number;
  offDays: number;
  present: number;
  late: number;
  halfDay: number;
  absent: number;
  duty: number;
  unmarked: number;
  notEmployedDays: number;
  leave: Record<string, { name: string; paid: number; unpaid: number }>;
  lateToLeave: number;
  lateUnpaid: number;
  lateFines: number;
  unpaidDays: number;
}
export interface RegisterMonth {
  month: string;
  locked: boolean;
  days: Array<{ date: string; off: string | null }>;
  staff: Array<{
    id: number;
    name: string;
    employeeCode: string | null;
    category: string;
    joiningDate: string | null;
    leavingDate: string | null;
    marks: Record<string, string>;
    summary: MonthSummary;
    balances: LeaveBalance[];
  }>;
}
export interface PersonMonth {
  month: string;
  staffId: number;
  name: string;
  leaveYearFrom: string;
  days: Array<{ date: string; off: string | null; record: DayRecord | null }>;
  summary: MonthSummary;
  balances: LeaveBalance[];
}

export interface PayrollRules {
  staffSundayOff: boolean;
  staffOffSaturdays: number[];
  payDayBasis: "MONTH_DAYS" | "THIRTY" | "WORKING_DAYS";
  latesPerDay: number;
  lateLeaveTypeId: number | null;
  lateFineAmount: number;
  reportingTime: string;
  leavingTime: string;
  workHoursPerDay: number;
  payFromDay: number;
  payToDay: number;
  unmarkedAs: "PRESENT" | "ABSENT";
}
export interface SalaryComponent {
  id: number;
  name: string;
  kind: "EARNING" | "DEDUCTION";
  calc: "FIXED" | "PERCENT";
  percent: number | null;
  percentOf: "BASIC" | "GROSS" | null;
  maxAmount: number | null;
  prorate: boolean;
  isBasic: boolean;
  isActive: boolean;
  order: number;
}
export interface HoldRule {
  id: number;
  name: string;
  fromDate: string;
  toDate: string;
  releaseMonth: string;
  staffCategories: string[];
  isActive: boolean;
}
export interface PayrollSettings {
  rules: PayrollRules;
  leaveTypes: LeaveType[];
  components: SalaryComponent[];
  holdRules: HoldRule[];
}

export interface SalaryRow {
  id: number;
  name: string;
  employeeCode: string | null;
  category: string;
  joiningDate: string | null;
  hasBank: boolean;
  current: { effectiveFrom: string; amounts: Record<string, number>; note: string | null } | null;
  monthly: number;
  history: Array<{ id: number; effectiveFrom: string; amounts: Record<string, number>; note: string | null; createdAt: string }>;
}
export interface SalaryList {
  components: SalaryComponent[];
  staff: SalaryRow[];
}

export interface PayLine {
  label: string;
  amount: number;
  full?: number;
}
export interface PayslipCalc {
  basisDays: number;
  lopDays: number;
  paidDays: number;
  perDay: number;
  earnings: PayLine[];
  gross: number;
  additions: PayLine[];
  deductions: PayLine[];
  holds: Array<PayLine & { ruleId: number; releaseMonth: string; days: number }>;
  releases: Array<PayLine & { holdId: number; fromMonth: string }>;
  totalDeductions: number;
  net: number;
}
export interface Adjustment {
  label: string;
  amount: number;
  kind: "ADD" | "DEDUCT";
}
export interface Payslip {
  id: number;
  staffId: number;
  name: string;
  employeeCode: string | null;
  category: string | null;
  gross: number;
  totalDeductions: number;
  net: number;
  netCalculated: number;
  withheld: boolean;
  withheldReason: string | null;
  adjustments: Adjustment[];
  paidOn: string | null;
  paymentMode: string | null;
  paymentRef: string | null;
  hasBank: boolean;
  month?: string;
  label?: string;
  runStatus?: string;
  data: {
    staff: { name: string; employeeCode: string | null; category: string; joiningDate: string | null; bankName: string | null; bankAccountLast4: string | null };
    salaryFrom: string;
    attendance: MonthSummary & { days: number };
    leaveBalance: Array<{ code: string; quota: number; used: number; left: number }>;
    calc: PayslipCalc;
  };
}
export interface RunListItem {
  id: number;
  month: string;
  label: string;
  status: "DRAFT" | "FINALIZED";
  finalizedAt: string | null;
  people: number;
  gross: number;
  net: number;
  paid: number;
  toPay: number;
}
export interface PayrollRunDetail {
  id: number;
  month: string;
  label: string;
  status: "DRAFT" | "FINALIZED";
  note: string | null;
  finalizedAt: string | null;
  payWindow: { from: number; to: number };
  totals: { gross: number; deductions: number; net: number; paid: number };
  warnings: { unmarkedDays: Array<{ name: string; days: number }>; noSalary: Array<{ id: number; name: string; category: string }>; noBank: string[] };
  payslips: Payslip[];
}
export interface HeldAmount {
  id: number;
  name: string;
  label: string;
  amount: number;
  fromMonth: string;
  releaseMonth: string;
  releasedIn: string | null;
}

export interface SubFree {
  staffId: number;
  name: string;
  sameClass: boolean;
  sameSubject: boolean;
  coveredThisMonth: number;
  periodsToday: number;
}
export interface SubPeriod {
  slotId: number;
  periodNumber: number;
  className: string;
  subject: string | null;
  room: string | null;
  substitute: { id: number; staffId: number; name: string; note: string | null } | null;
  free: SubFree[];
}
export interface SubDay {
  date: string;
  weekday: string;
  off: string | null;
  periods: number;
  away: Array<{ staffId: number; name: string; reason: string; periods: SubPeriod[] }>;
  teachers: Array<{ staffId: number; name: string }>;
  canAdd: Array<{ staffId: number; name: string }>;
}
export interface MyCover {
  id: number;
  date: string;
  periodNumber: number;
  className: string;
  subject: string | null;
  room: string | null;
  forTeacher: string;
  note: string | null;
}
export interface SubReport {
  month: string;
  total: number;
  teachers: Array<{ staffId: number; name: string; covered: number; coveredFor: number }>;
}

const ATT = ["StaffAttendance", "Payroll"] as const;

export const staffPayrollApi = erpApi.injectEndpoints({
  endpoints: (b) => ({
    // ----- staff attendance -----
    getStaffLeaveTypes: b.query<LeaveTypeLite[], void>({ query: () => "staff-attendance/leave-types", transformResponse: unwrap, providesTags: ["Payroll"] }),
    getMyLeaveBalances: b.query<LeaveBalance[], void>({ query: () => "staff-attendance/me/balances", transformResponse: unwrap, providesTags: [...ATT, "Leave"] }),
    getStaffBalances: b.query<LeaveBalance[], number>({ query: (id) => `staff-attendance/balances/${id}`, transformResponse: unwrap, providesTags: [...ATT, "Leave"] }),
    getStaffDay: b.query<RegisterDay, string>({ query: (date) => ({ url: "staff-attendance/day", params: { date } }), transformResponse: unwrap, providesTags: [...ATT, "Leave"] }),
    saveStaffDay: b.mutation<{ saved: number; cleared: number }, { date: string; entries: DayEntry[] }>({
      query: (body) => ({ url: "staff-attendance/day", method: "PUT", body }),
      transformResponse: unwrap,
      invalidatesTags: [...ATT, "Substitution"],
    }),
    getStaffMonth: b.query<RegisterMonth, string>({ query: (month) => ({ url: "staff-attendance/month", params: { month } }), transformResponse: unwrap, providesTags: [...ATT, "Leave"] }),
    getStaffPersonMonth: b.query<PersonMonth, { staffId: number; month: string }>({
      query: ({ staffId, month }) => ({ url: `staff-attendance/person/${staffId}`, params: { month } }),
      transformResponse: unwrap,
      providesTags: [...ATT, "Leave"],
    }),
    getMyStaffMonth: b.query<PersonMonth, string>({ query: (month) => ({ url: "staff-attendance/me", params: { month } }), transformResponse: unwrap, providesTags: [...ATT, "Leave"] }),

    // ----- payroll -----
    getPayrollSettings: b.query<PayrollSettings, void>({ query: () => "payroll/settings", transformResponse: unwrap, providesTags: ["Payroll"] }),
    updatePayrollRules: b.mutation<PayrollSettings, Partial<PayrollRules>>({ query: (body) => ({ url: "payroll/settings/rules", method: "PUT", body }), transformResponse: unwrap, invalidatesTags: [...ATT] }),
    saveLeaveType: b.mutation<PayrollSettings, Partial<LeaveType> & { id?: number }>({
      query: ({ id, ...body }) => ({ url: id ? `payroll/settings/leave-types/${id}` : "payroll/settings/leave-types", method: id ? "PUT" : "POST", body }),
      transformResponse: unwrap,
      invalidatesTags: [...ATT],
    }),
    saveComponent: b.mutation<PayrollSettings, Partial<SalaryComponent> & { id?: number }>({
      query: ({ id, ...body }) => ({ url: id ? `payroll/settings/components/${id}` : "payroll/settings/components", method: id ? "PUT" : "POST", body }),
      transformResponse: unwrap,
      invalidatesTags: ["Payroll"],
    }),
    saveHoldRule: b.mutation<PayrollSettings, Partial<HoldRule> & { id?: number }>({
      query: ({ id, ...body }) => ({ url: id ? `payroll/settings/hold-rules/${id}` : "payroll/settings/hold-rules", method: id ? "PUT" : "POST", body }),
      transformResponse: unwrap,
      invalidatesTags: ["Payroll"],
    }),
    deleteHoldRule: b.mutation<PayrollSettings, number>({ query: (id) => ({ url: `payroll/settings/hold-rules/${id}`, method: "DELETE" }), transformResponse: unwrap, invalidatesTags: ["Payroll"] }),
    getSalaries: b.query<SalaryList, void>({ query: () => "payroll/salaries", transformResponse: unwrap, providesTags: ["Payroll"] }),
    setSalary: b.mutation<SalaryList, { staffId: number; effectiveFrom: string; amounts: Record<string, number | string>; note?: string }>({
      query: ({ staffId, ...body }) => ({ url: `payroll/salaries/${staffId}`, method: "PUT", body }),
      transformResponse: unwrap,
      invalidatesTags: ["Payroll"],
    }),
    deleteSalaryEntry: b.mutation<SalaryList, number>({ query: (id) => ({ url: `payroll/salaries/entry/${id}`, method: "DELETE" }), transformResponse: unwrap, invalidatesTags: ["Payroll"] }),
    getHeldAmounts: b.query<HeldAmount[], void>({ query: () => "payroll/holds", transformResponse: unwrap, providesTags: ["Payroll"] }),
    getPayrollRuns: b.query<{ runs: RunListItem[]; nextMonth: string }, void>({ query: () => "payroll/runs", transformResponse: unwrap, providesTags: ["Payroll"] }),
    getPayrollRun: b.query<PayrollRunDetail, number>({ query: (id) => `payroll/runs/${id}`, transformResponse: unwrap, providesTags: ["Payroll"] }),
    createPayrollRun: b.mutation<PayrollRunDetail, string>({ query: (month) => ({ url: "payroll/runs", method: "POST", body: { month }, timeout: 120_000 }), transformResponse: unwrap, invalidatesTags: [...ATT] }),
    recalculateRun: b.mutation<PayrollRunDetail, number>({ query: (id) => ({ url: `payroll/runs/${id}/recalculate`, method: "POST", timeout: 120_000 }), transformResponse: unwrap, invalidatesTags: ["Payroll"] }),
    finalizeRun: b.mutation<PayrollRunDetail, number>({ query: (id) => ({ url: `payroll/runs/${id}/finalize`, method: "POST", timeout: 120_000 }), transformResponse: unwrap, invalidatesTags: [...ATT, "Account"] }),
    reopenRun: b.mutation<PayrollRunDetail, { id: number; reason: string }>({ query: ({ id, reason }) => ({ url: `payroll/runs/${id}/reopen`, method: "POST", body: { reason } }), transformResponse: unwrap, invalidatesTags: [...ATT, "Account"] }),
    deleteRun: b.mutation<unknown, number>({ query: (id) => ({ url: `payroll/runs/${id}`, method: "DELETE" }), invalidatesTags: ["Payroll"] }),
    updatePayslip: b.mutation<PayrollRunDetail, { id: number; adjustments?: Adjustment[]; withheld?: boolean; withheldReason?: string }>({
      query: ({ id, ...body }) => ({ url: `payroll/payslips/${id}`, method: "PUT", body, timeout: 120_000 }),
      transformResponse: unwrap,
      invalidatesTags: ["Payroll"],
    }),
    markPaid: b.mutation<PayrollRunDetail & { marked: number }, { runId: number; payslipIds: number[]; paidOn: string; paymentMode: string; paymentRef?: string }>({
      query: ({ runId, ...body }) => ({ url: `payroll/runs/${runId}/pay`, method: "POST", body }),
      transformResponse: unwrap,
      invalidatesTags: ["Payroll", "Account"],
    }),
    unmarkPaid: b.mutation<PayrollRunDetail, { id: number; reason: string }>({
      query: ({ id, reason }) => ({ url: `payroll/payslips/${id}/unpay`, method: "POST", body: { reason } }),
      transformResponse: unwrap,
      invalidatesTags: ["Payroll", "Account"],
    }),
    downloadPayrollExcel: b.mutation<{ saved: string }, { runId: number; kind: "register" | "bank" }>({
      query: ({ runId, kind }) => ({ url: `payroll/runs/${runId}/export`, params: { kind }, responseHandler: saveFile, timeout: 120_000 }),
    }),
    getMyPayslips: b.query<Payslip[], void>({ query: () => "payroll/me", transformResponse: unwrap, providesTags: ["Payroll"] }),

    // ----- substitution -----
    getSubDay: b.query<SubDay, { date: string; extra?: number[] }>({
      query: ({ date, extra }) => ({ url: "substitution/day", params: { date, extra: extra?.length ? extra.join(",") : undefined } }),
      transformResponse: unwrap,
      providesTags: ["Substitution", "StaffAttendance", "Leave"],
    }),
    assignSub: b.mutation<unknown, { date: string; slotId: number; substituteStaffId: number | null; note?: string }>({
      query: (body) => ({ url: "substitution", method: "PUT", body }),
      invalidatesTags: ["Substitution"],
    }),
    getSubReport: b.query<SubReport, string>({ query: (month) => ({ url: "substitution/report", params: { month } }), transformResponse: unwrap, providesTags: ["Substitution"] }),
    getMyCovers: b.query<MyCover[], void>({ query: () => "substitution/mine", transformResponse: unwrap, providesTags: ["Substitution"] }),
    // Teachers ticked "Substitution in-charge" (and the office) may arrange cover.
    getSubAccess: b.query<{ canArrange: boolean }, void>({ query: () => "substitution/access", transformResponse: unwrap, providesTags: ["Substitution"] }),
  }),
});

export const {
  useGetStaffLeaveTypesQuery,
  useGetMyLeaveBalancesQuery,
  useGetStaffBalancesQuery,
  useGetStaffDayQuery,
  useSaveStaffDayMutation,
  useGetStaffMonthQuery,
  useGetStaffPersonMonthQuery,
  useGetMyStaffMonthQuery,
  useGetPayrollSettingsQuery,
  useUpdatePayrollRulesMutation,
  useSaveLeaveTypeMutation,
  useSaveComponentMutation,
  useSaveHoldRuleMutation,
  useDeleteHoldRuleMutation,
  useGetSalariesQuery,
  useSetSalaryMutation,
  useDeleteSalaryEntryMutation,
  useGetHeldAmountsQuery,
  useGetPayrollRunsQuery,
  useGetPayrollRunQuery,
  useCreatePayrollRunMutation,
  useRecalculateRunMutation,
  useFinalizeRunMutation,
  useReopenRunMutation,
  useDeleteRunMutation,
  useUpdatePayslipMutation,
  useMarkPaidMutation,
  useUnmarkPaidMutation,
  useDownloadPayrollExcelMutation,
  useGetMyPayslipsQuery,
  useGetSubDayQuery,
  useAssignSubMutation,
  useGetSubReportQuery,
  useGetMyCoversQuery,
  useGetSubAccessQuery,
} = staffPayrollApi;

// Shared formatting.
export const inr = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
export const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const errorText = (err: unknown, fallback: string) => (err as { data?: { message?: string } })?.data?.message ?? fallback;
