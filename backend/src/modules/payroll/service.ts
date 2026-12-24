import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";
import {
  addMonths,
  computePayslip,
  isMonth,
  monthLabel,
  monthRange,
  round2,
  type Adjustment,
  type Component,
  type HoldRuleInfo,
  type ReleaseInfo,
} from "./calc";
import { getPayrollSetting, iso, loadLeaveTypes, loadYear, parseDay, toDate, todayIso, walkYear } from "./data";

// Payroll (Super Admin). Rules are settings, not code: leave types, salary components, the
// late-mark rule, per-day basis, hold-and-release rules. Each month is a run: DRAFT (calculate,
// adjust, recalculate) → FINALIZED (attendance locked, holds recorded) → payments recorded per
// person. Payslips keep a snapshot, so changing a rule later never changes a finalized month.
type Actor = { id: number };

const audit = (actor: Actor, action: string, entityType: string, entityId: number, values?: unknown) =>
  prisma.feeAuditLog.create({ data: { action, entityType, entityId, userId: actor.id, newValues: values === undefined ? null : JSON.stringify(values).slice(0, 4000) } });

const num = (v: unknown, label: string, { min = 0, max = 10_000_000, allowNull = false, step }: { min?: number; max?: number; allowNull?: boolean; step?: number } = {}) => {
  if ((v === null || v === "" || v === undefined) && allowNull) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw httpError(400, `${label} must be a number from ${min} to ${max}`);
  if (step && Math.abs(Math.round(n / step) * step - n) > 1e-9) throw httpError(400, `${label} must be in steps of ${step}`);
  return n;
};
const text = (v: unknown, label: string, max = 80, required = true) => {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t && required) throw httpError(400, `${label} is required`);
  if (t.length > max) throw httpError(400, `${label} must be at most ${max} characters`);
  return t || null;
};
const bool = (v: unknown, label: string) => {
  if (typeof v !== "boolean") throw httpError(400, `${label} must be yes or no`);
  return v;
};
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const STAFF_CATEGORIES = ["TEACHER", "PRINCIPAL", "VICE_PRINCIPAL", "COORDINATOR", "ACADEMIC_HEAD", "GUARD", "DRIVER", "CLEANING_STAFF", "HOUSEKEEPING_STAFF", "SECURITY_STAFF", "OFFICE_STAFF", "ADMIN_STAFF", "ACCOUNTANT", "SUPPORT_STAFF", "OTHER"];

// ---------------------------------------------------------------------------
// Settings: rules, leave types, components, hold rules
// ---------------------------------------------------------------------------

const shapeComponent = (c: any) => ({
  id: c.id,
  name: c.name,
  kind: c.kind,
  calc: c.calc,
  percent: c.percent === null ? null : Number(c.percent),
  percentOf: c.percentOf,
  maxAmount: c.maxAmount === null ? null : Number(c.maxAmount),
  prorate: c.prorate,
  isBasic: c.isBasic,
  isActive: c.isActive,
  order: c.order,
});

const shapeHoldRule = (h: any) => ({
  id: h.id,
  name: h.name,
  fromDate: iso(h.fromDate),
  toDate: iso(h.toDate),
  releaseMonth: h.releaseMonth,
  staffCategories: h.staffCategories,
  isActive: h.isActive,
});

export const getSettings = async () => {
  const [s, leaveTypes, components, holdRules] = await Promise.all([
    getPayrollSetting(),
    loadLeaveTypes(),
    prisma.salaryComponent.findMany({ orderBy: [{ order: "asc" }, { id: "asc" }] }),
    prisma.salaryHoldRule.findMany({ orderBy: { fromDate: "desc" } }),
  ]);
  return {
    rules: {
      staffSundayOff: s.staffSundayOff,
      staffOffSaturdays: s.staffOffSaturdays,
      payDayBasis: s.payDayBasis,
      latesPerDay: s.latesPerDay,
      lateLeaveTypeId: s.lateLeaveTypeId,
      lateFineAmount: Number(s.lateFineAmount),
      reportingTime: s.reportingTime,
      leavingTime: s.leavingTime,
      workHoursPerDay: Number(s.workHoursPerDay),
      payFromDay: s.payFromDay,
      payToDay: s.payToDay,
      unmarkedAs: s.unmarkedAs,
    },
    leaveTypes,
    components: components.map(shapeComponent),
    holdRules: holdRules.map(shapeHoldRule),
  };
};

export const updateRules = async (actor: Actor, body: any) => {
  const data: Record<string, unknown> = {};
  if (body.staffSundayOff !== undefined) data.staffSundayOff = bool(body.staffSundayOff, "Sunday off");
  if (body.staffOffSaturdays !== undefined) {
    const list = Array.isArray(body.staffOffSaturdays) ? [...new Set<number>(body.staffOffSaturdays.map(Number))] : null;
    if (!list || list.some((n) => !Number.isInteger(n) || n < 1 || n > 5)) throw httpError(400, "Saturdays off must be a list of 1–5");
    data.staffOffSaturdays = list.sort();
  }
  if (body.payDayBasis !== undefined) {
    if (!["MONTH_DAYS", "THIRTY", "WORKING_DAYS"].includes(body.payDayBasis)) throw httpError(400, "Unknown per-day basis");
    data.payDayBasis = body.payDayBasis;
  }
  if (body.latesPerDay !== undefined) data.latesPerDay = num(body.latesPerDay, "Late marks per day", { max: 31, step: 1 });
  if (body.lateLeaveTypeId !== undefined) {
    if (body.lateLeaveTypeId === null || body.lateLeaveTypeId === "") data.lateLeaveTypeId = null;
    else {
      const t = await prisma.staffLeaveType.findUnique({ where: { id: Number(body.lateLeaveTypeId) } });
      if (!t) throw httpError(400, "Unknown leave type");
      data.lateLeaveTypeId = t.id;
    }
  }
  if (body.lateFineAmount !== undefined) data.lateFineAmount = num(body.lateFineAmount, "Late fine", { max: 100_000 });
  for (const k of ["reportingTime", "leavingTime"] as const) {
    if (body[k] !== undefined) {
      if (typeof body[k] !== "string" || !TIME_RE.test(body[k])) throw httpError(400, "Times must look like 07:30");
      data[k] = body[k];
    }
  }
  if (body.workHoursPerDay !== undefined) data.workHoursPerDay = num(body.workHoursPerDay, "Working hours", { min: 1, max: 24, step: 0.5 });
  if (body.payFromDay !== undefined) data.payFromDay = num(body.payFromDay, "Salary from day", { min: 1, max: 31, step: 1 });
  if (body.payToDay !== undefined) data.payToDay = num(body.payToDay, "Salary to day", { min: 1, max: 31, step: 1 });
  if (body.unmarkedAs !== undefined) {
    if (!["PRESENT", "ABSENT"].includes(body.unmarkedAs)) throw httpError(400, "Unmarked days must count as present or absent");
    data.unmarkedAs = body.unmarkedAs;
  }
  const current = await getPayrollSetting();
  const fromDay = (data.payFromDay as number | undefined) ?? current.payFromDay;
  const toDay = (data.payToDay as number | undefined) ?? current.payToDay;
  if (fromDay > toDay) throw httpError(400, "Salary 'from' day must be on or before the 'to' day");
  await prisma.payrollSetting.update({ where: { id: 1 }, data });
  await audit(actor, "UPDATE_PAYROLL_RULES", "PayrollSetting", 1, data);
  return getSettings();
};

const parseLeaveType = (body: any, partial: boolean) => {
  const data: Record<string, unknown> = {};
  if (!partial || body.code !== undefined) {
    const code = String(body.code ?? "").trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9]{0,9}$/.test(code)) throw httpError(400, "Code must be 1–10 letters or numbers, e.g. CL");
    data.code = code;
  }
  if (!partial || body.name !== undefined) data.name = text(body.name, "Name", 60);
  if (!partial || body.daysPerYear !== undefined) data.daysPerYear = num(body.daysPerYear, "Days per year", { max: 365, step: 0.5, allowNull: true });
  if (!partial || body.isPaid !== undefined) data.isPaid = bool(body.isPaid ?? true, "Paid");
  if (!partial || body.maxAtOnce !== undefined) data.maxAtOnce = num(body.maxAtOnce, "Most days at a time", { min: 1, max: 365, step: 1, allowNull: true });
  if (body.isActive !== undefined) data.isActive = bool(body.isActive, "Active");
  if (body.order !== undefined) data.order = num(body.order, "Order", { max: 999, step: 1 });
  return data;
};

export const createLeaveType = async (actor: Actor, body: any) => {
  const data = parseLeaveType(body, false);
  if (await prisma.staffLeaveType.findUnique({ where: { code: data.code as string } })) throw httpError(409, `There is already a leave type ${data.code}`);
  const t = await prisma.staffLeaveType.create({ data: data as any });
  await audit(actor, "CREATE_LEAVE_TYPE", "StaffLeaveType", t.id, data);
  return getSettings();
};

export const updateLeaveType = async (actor: Actor, id: number, body: any) => {
  const data = parseLeaveType(body, true);
  if (data.code) {
    const other = await prisma.staffLeaveType.findUnique({ where: { code: data.code as string } });
    if (other && other.id !== id) throw httpError(409, `There is already a leave type ${data.code}`);
  }
  await prisma.staffLeaveType.update({ where: { id }, data: data as any }).catch(() => {
    throw httpError(404, "Leave type not found");
  });
  await audit(actor, "UPDATE_LEAVE_TYPE", "StaffLeaveType", id, data);
  return getSettings();
};

const parseComponent = (body: any, partial: boolean) => {
  const data: Record<string, unknown> = {};
  if (!partial || body.name !== undefined) data.name = text(body.name, "Name", 60);
  if (!partial || body.kind !== undefined) {
    if (!["EARNING", "DEDUCTION"].includes(body.kind)) throw httpError(400, "Choose earning or deduction");
    data.kind = body.kind;
  }
  if (!partial || body.calc !== undefined) {
    if (!["FIXED", "PERCENT"].includes(body.calc)) throw httpError(400, "Choose a fixed amount or a percentage");
    data.calc = body.calc;
  }
  if (body.percent !== undefined) data.percent = num(body.percent, "Percentage", { max: 100, allowNull: true });
  if (body.percentOf !== undefined) {
    if (body.percentOf !== null && !["BASIC", "GROSS"].includes(body.percentOf)) throw httpError(400, "Percentage of basic or gross");
    data.percentOf = body.percentOf;
  }
  if (body.maxAmount !== undefined) data.maxAmount = num(body.maxAmount, "Maximum", { allowNull: true });
  if (body.prorate !== undefined) data.prorate = bool(body.prorate, "Reduce for unpaid days");
  if (body.isBasic !== undefined) data.isBasic = bool(body.isBasic, "Basic");
  if (body.isActive !== undefined) data.isActive = bool(body.isActive, "Active");
  if (body.order !== undefined) data.order = num(body.order, "Order", { max: 999, step: 1 });
  return data;
};

const checkComponent = (c: { calc: string; percent: unknown; percentOf: unknown; kind: string; isBasic: boolean }) => {
  if (c.calc === "PERCENT" && (c.percent === null || c.percent === undefined)) throw httpError(400, "Enter the percentage");
  if (c.calc === "PERCENT" && !c.percentOf) throw httpError(400, "Choose percentage of basic or gross");
  if (c.isBasic && (c.kind !== "EARNING" || c.calc !== "FIXED")) throw httpError(400, "The basic salary must be a fixed earning");
};

export const createComponent = async (actor: Actor, body: any) => {
  const data = parseComponent(body, false);
  checkComponent({ calc: data.calc as string, percent: data.percent, percentOf: data.percentOf, kind: data.kind as string, isBasic: !!data.isBasic });
  const c = await prisma.$transaction(async (tx) => {
    if (data.isBasic) await tx.salaryComponent.updateMany({ data: { isBasic: false } });
    return tx.salaryComponent.create({ data: data as any });
  });
  await audit(actor, "CREATE_SALARY_COMPONENT", "SalaryComponent", c.id, data);
  return getSettings();
};

export const updateComponent = async (actor: Actor, id: number, body: any) => {
  const existing = await prisma.salaryComponent.findUnique({ where: { id } });
  if (!existing) throw httpError(404, "Component not found");
  const data = parseComponent(body, true);
  const merged = { ...shapeComponent(existing), ...data } as any;
  checkComponent(merged);
  await prisma.$transaction(async (tx) => {
    if (data.isBasic) await tx.salaryComponent.updateMany({ where: { id: { not: id } }, data: { isBasic: false } });
    await tx.salaryComponent.update({ where: { id }, data: data as any });
  });
  await audit(actor, "UPDATE_SALARY_COMPONENT", "SalaryComponent", id, data);
  return getSettings();
};

const parseHoldRule = (body: any) => {
  const fromDate = parseDay(body.fromDate, "From date");
  const toDateS = parseDay(body.toDate, "To date");
  if (toDateS < fromDate) throw httpError(400, "The end date can't be before the start date");
  if (!isMonth(body.releaseMonth)) throw httpError(400, "Choose the month the held salary is paid in");
  if (body.releaseMonth <= toDateS.slice(0, 7)) throw httpError(400, "The held salary must be paid in a later month than the hold ends");
  const cats = Array.isArray(body.staffCategories) ? body.staffCategories.map(String) : [];
  if (cats.some((c: string) => !STAFF_CATEGORIES.includes(c))) throw httpError(400, "Unknown staff type");
  return {
    name: text(body.name, "Name", 80),
    fromDate: toDate(fromDate),
    toDate: toDate(toDateS),
    releaseMonth: body.releaseMonth as string,
    staffCategories: cats,
    isActive: body.isActive === undefined ? true : bool(body.isActive, "Active"),
  };
};

export const createHoldRule = async (actor: Actor, body: any) => {
  const data = parseHoldRule(body);
  const r = await prisma.salaryHoldRule.create({ data: data as any });
  await audit(actor, "CREATE_HOLD_RULE", "SalaryHoldRule", r.id, body);
  return getSettings();
};

export const updateHoldRule = async (actor: Actor, id: number, body: any) => {
  const data = parseHoldRule(body);
  await prisma.salaryHoldRule.update({ where: { id }, data: data as any }).catch(() => {
    throw httpError(404, "Hold rule not found");
  });
  await audit(actor, "UPDATE_HOLD_RULE", "SalaryHoldRule", id, body);
  return getSettings();
};

export const deleteHoldRule = async (actor: Actor, id: number) => {
  const used = await prisma.salaryHold.count({ where: { ruleId: id } });
  if (used) throw httpError(409, "Salary has already been held under this rule — switch it off instead of deleting it");
  await prisma.salaryHoldRule.delete({ where: { id } }).catch(() => {
    throw httpError(404, "Hold rule not found");
  });
  await audit(actor, "DELETE_HOLD_RULE", "SalaryHoldRule", id);
  return getSettings();
};

// ---------------------------------------------------------------------------
// Salaries
// ---------------------------------------------------------------------------

const staffSelect = {
  id: true,
  staffCategory: true,
  employeeCode: true,
  joiningDate: true,
  leavingDate: true,
  isActive: true,
  bankName: true,
  bankAccountNo: true,
  bankIfsc: true,
  user: { select: { name: true } },
} as const;

type SalaryRow = { id: number; effectiveFrom: Date; amounts: unknown; note: string | null; createdAt: Date };
const salaryOn = (list: SalaryRow[], dateIso: string): SalaryRow | null =>
  list.filter((s) => iso(s.effectiveFrom) <= dateIso).sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0] ?? null;

export const listSalaries = async () => {
  const today = todayIso();
  const [staff, components] = await Promise.all([
    prisma.staff.findMany({
      where: { OR: [{ isActive: true, leavingDate: null }, { leavingDate: { gte: toDate(today) } }] },
      select: { ...staffSelect, salaries: { orderBy: { effectiveFrom: "desc" } } },
      orderBy: { user: { name: "asc" } },
    }),
    prisma.salaryComponent.findMany({ where: { isActive: true, calc: "FIXED" }, orderBy: [{ order: "asc" }, { id: "asc" }] }),
  ]);
  return {
    components: components.map(shapeComponent),
    staff: staff.map((s) => {
      const current = salaryOn(s.salaries, today) ?? s.salaries[s.salaries.length - 1] ?? null;
      const amounts = (current?.amounts ?? {}) as Record<string, number>;
      return {
        id: s.id,
        name: s.user?.name ?? "—",
        employeeCode: s.employeeCode,
        category: s.staffCategory,
        joiningDate: s.joiningDate ? iso(s.joiningDate) : null,
        hasBank: !!(s.bankAccountNo && s.bankIfsc),
        current: current ? { effectiveFrom: iso(current.effectiveFrom), amounts, note: current.note } : null,
        monthly: round2(components.filter((c) => c.kind === "EARNING").reduce((sum, c) => sum + (Number(amounts[String(c.id)]) || 0), 0)),
        history: s.salaries.map((h) => ({ id: h.id, effectiveFrom: iso(h.effectiveFrom), amounts: h.amounts, note: h.note, createdAt: h.createdAt })),
      };
    }),
  };
};

export const setSalary = async (actor: Actor, staffId: number, body: any) => {
  const staff = await prisma.staff.findUnique({ where: { id: staffId }, select: { id: true } });
  if (!staff) throw httpError(404, "Staff member not found");
  const effectiveFrom = parseDay(body?.effectiveFrom, "Effective from");
  const fixed = await prisma.salaryComponent.findMany({ where: { calc: "FIXED" } });
  const amounts: Record<string, number> = {};
  for (const c of fixed) {
    const raw = body?.amounts?.[String(c.id)];
    if (raw === undefined || raw === null || raw === "") continue;
    const n = num(raw, c.name, { max: 10_000_000 })!;
    if (n > 0) amounts[String(c.id)] = round2(n);
  }
  const note = text(body?.note, "Note", 200, false);
  const row = await prisma.staffSalary.upsert({
    where: { staffId_effectiveFrom: { staffId, effectiveFrom: toDate(effectiveFrom) } },
    create: { staffId, effectiveFrom: toDate(effectiveFrom), amounts, note, createdByUserId: actor.id },
    update: { amounts, note, createdByUserId: actor.id },
  });
  await audit(actor, "SET_SALARY", "StaffSalary", row.id, { staffId, effectiveFrom, amounts, note });
  return listSalaries();
};

export const deleteSalary = async (actor: Actor, salaryId: number) => {
  const row = await prisma.staffSalary.findUnique({ where: { id: salaryId } });
  if (!row) throw httpError(404, "Salary entry not found");
  await prisma.staffSalary.delete({ where: { id: salaryId } });
  await audit(actor, "DELETE_SALARY", "StaffSalary", salaryId, { staffId: row.staffId, effectiveFrom: iso(row.effectiveFrom), amounts: row.amounts });
  return listSalaries();
};

// ---------------------------------------------------------------------------
// Payroll runs
// ---------------------------------------------------------------------------

const parseAdjustments = (raw: unknown): Adjustment[] => {
  if (!Array.isArray(raw)) throw httpError(400, "Adjustments must be a list");
  if (raw.length > 20) throw httpError(400, "At most 20 adjustments");
  return raw.map((a: any) => {
    if (!["ADD", "DEDUCT"].includes(a?.kind)) throw httpError(400, "Each adjustment is an addition or a deduction");
    return { label: text(a.label, "Adjustment name", 80)!, amount: num(a.amount, "Adjustment amount", { min: 0.01, max: 10_000_000 })!, kind: a.kind };
  });
};

const eligibleStaff = (month: string) => {
  const { from, to } = monthRange(month);
  return prisma.staff.findMany({
    where: {
      AND: [
        { OR: [{ joiningDate: null }, { joiningDate: { lte: toDate(to) } }] },
        { OR: [{ leavingDate: null, isActive: true }, { leavingDate: { gte: toDate(from) } }] },
      ],
    },
    select: { ...staffSelect, salaries: true },
  });
};

// (Re)calculate every payslip of a DRAFT run. Adjustments and "withheld" entered earlier are kept.
const calculateRun = async (runId: number) => {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId }, include: { payslips: true } });
  if (!run) throw httpError(404, "Payroll not found");
  if (run.status !== "DRAFT") throw httpError(409, "This payroll is final — reopen it to recalculate");
  const month = run.month;
  const { from, to } = monthRange(month);

  const [staffAll, components, holdRules, pendingHolds] = await Promise.all([
    eligibleStaff(month),
    prisma.salaryComponent.findMany({ where: { isActive: true } }),
    prisma.salaryHoldRule.findMany({ where: { isActive: true, fromDate: { lte: toDate(to) }, toDate: { gte: toDate(from) }, releaseMonth: { gt: month } } }),
    prisma.salaryHold.findMany({ where: { releaseMonth: month, releasedPayslipId: null, payslip: { run: { status: "FINALIZED" } } } }),
  ]);
  const staff = staffAll.filter((s) => salaryOn(s.salaries, to));
  const ctx = await loadYear(staff.map((s) => s.id), month);
  const { rules, types, off } = ctx;
  const comps: Component[] = components.map((c) => ({
    id: c.id,
    name: c.name,
    kind: c.kind as Component["kind"],
    calc: c.calc as Component["calc"],
    percent: c.percent === null ? null : Number(c.percent),
    percentOf: (c.percentOf as Component["percentOf"]) ?? null,
    maxAmount: c.maxAmount === null ? null : Number(c.maxAmount),
    prorate: c.prorate,
    isBasic: c.isBasic,
    order: c.order,
  }));
  const existing = new Map<number, (typeof run.payslips)[number]>(run.payslips.map((p) => [p.staffId, p]));

  await prisma.$transaction(
    async (tx) => {
      for (const s of staff) {
        const salary = salaryOn(s.salaries, to)!;
        const joiningDate = s.joiningDate ? iso(s.joiningDate) : null;
        const leavingDate = s.leavingDate ? iso(s.leavingDate) : null;
        const { walk } = walkYear(ctx, s);
        const prev = existing.get(s.id);
        const adjustments = (prev?.adjustments as unknown as Adjustment[]) ?? [];
        const myHoldRules: HoldRuleInfo[] = holdRules
          .filter((h) => h.staffCategories.length === 0 || h.staffCategories.includes(s.staffCategory))
          .map((h) => ({ id: h.id, name: h.name, fromDate: iso(h.fromDate), toDate: iso(h.toDate), releaseMonth: h.releaseMonth }));
        const releases: ReleaseInfo[] = pendingHolds.filter((h) => h.staffId === s.id).map((h) => ({ holdId: h.id, label: h.label, fromMonth: h.fromMonth, amount: Number(h.amount) }));
        const calc = computePayslip({
          month,
          walk,
          rules,
          off,
          joiningDate,
          leavingDate,
          components: comps,
          amounts: salary.amounts as Record<string, number>,
          holdRules: myHoldRules,
          releases,
          adjustments,
        });
        const withheld = prev?.withheld ?? false;
        const data = {
          staff: { name: s.user?.name ?? "—", employeeCode: s.employeeCode, category: s.staffCategory, joiningDate, bankName: s.bankName, bankAccountLast4: s.bankAccountNo ? s.bankAccountNo.slice(-4) : null },
          salaryFrom: iso(salary.effectiveFrom),
          attendance: {
            days: walk.days,
            workingDays: walk.workingDays,
            offDays: walk.offDays,
            present: walk.present,
            late: walk.late,
            halfDay: walk.halfDay,
            absent: walk.absent,
            duty: walk.duty,
            unmarked: walk.unmarked,
            notEmployedDays: walk.notEmployedDays,
            leave: walk.leave,
            lateToLeave: walk.lateToLeave,
            lateUnpaid: walk.lateUnpaid,
            lateFines: walk.lateFines,
            unpaidDays: walk.unpaidDays,
          },
          leaveBalance: types
            .filter((t) => t.isActive && t.daysPerYear !== null)
            .map((t) => ({ code: t.code, quota: t.daysPerYear, used: walk.used[t.id] ?? 0, left: Math.max(0, t.daysPerYear! - (walk.used[t.id] ?? 0)) })),
          calc,
          calculatedAt: new Date().toISOString(),
        };
        const values = { data: data as any, gross: calc.gross, totalDeductions: calc.totalDeductions, net: withheld ? 0 : calc.net };
        if (prev) await tx.payslip.update({ where: { id: prev.id }, data: values });
        else await tx.payslip.create({ data: { runId, staffId: s.id, ...values } });
      }
      // People no longer eligible (salary removed, left before the month) drop out.
      const keep = new Set(staff.map((s) => s.id));
      const drop = run.payslips.filter((p) => !keep.has(p.staffId)).map((p) => p.id);
      if (drop.length) await tx.payslip.deleteMany({ where: { id: { in: drop } } });
      await tx.payrollRun.update({ where: { id: runId }, data: { updatedAt: new Date() } });
    },
    { timeout: 60_000 }
  );
};

const shapePayslip = (p: any) => ({
  id: p.id,
  staffId: p.staffId,
  name: p.data?.staff?.name ?? p.staff?.user?.name ?? "—",
  employeeCode: p.data?.staff?.employeeCode ?? null,
  category: p.data?.staff?.category ?? null,
  gross: Number(p.gross),
  totalDeductions: Number(p.totalDeductions),
  net: Number(p.net),
  netCalculated: p.data?.calc?.net ?? Number(p.net),
  withheld: p.withheld,
  withheldReason: p.withheldReason,
  adjustments: p.adjustments,
  paidOn: p.paidOn ? iso(p.paidOn) : null,
  paymentMode: p.paymentMode,
  paymentRef: p.paymentRef,
  hasBank: !!p.data?.staff?.bankAccountLast4,
  data: p.data,
});

export const listRuns = async () => {
  const runs = await prisma.payrollRun.findMany({ orderBy: { month: "desc" }, include: { payslips: { select: { gross: true, net: true, paidOn: true, withheld: true } } } });
  return runs.map((r) => ({
    id: r.id,
    month: r.month,
    label: monthLabel(r.month),
    status: r.status,
    finalizedAt: r.finalizedAt,
    people: r.payslips.length,
    gross: round2(r.payslips.reduce((s, p) => s + Number(p.gross), 0)),
    net: round2(r.payslips.reduce((s, p) => s + Number(p.net), 0)),
    paid: r.payslips.filter((p) => p.paidOn).length,
    toPay: r.payslips.filter((p) => !p.paidOn && !p.withheld && Number(p.net) > 0).length,
  }));
};

export const getRun = async (id: number) => {
  const run = await prisma.payrollRun.findUnique({ where: { id }, include: { payslips: { include: { staff: { select: { user: { select: { name: true } } } } } } } });
  if (!run) throw httpError(404, "Payroll not found");
  const payslips = run.payslips.map(shapePayslip).sort((a, b) => a.name.localeCompare(b.name));
  // Staff on the books this month with no salary set: they're left out — say so.
  const eligible = await eligibleStaff(run.month);
  const { to } = monthRange(run.month);
  const noSalary = eligible.filter((s) => !salaryOn(s.salaries, to)).map((s) => ({ id: s.id, name: s.user?.name ?? "—", category: s.staffCategory }));
  const setting = await getPayrollSetting();
  return {
    id: run.id,
    month: run.month,
    label: monthLabel(run.month),
    status: run.status,
    note: run.note,
    finalizedAt: run.finalizedAt,
    payWindow: { from: setting.payFromDay, to: setting.payToDay },
    totals: {
      gross: round2(payslips.reduce((s, p) => s + p.gross, 0)),
      deductions: round2(payslips.reduce((s, p) => s + p.totalDeductions, 0)),
      net: round2(payslips.reduce((s, p) => s + p.net, 0)),
      paid: round2(payslips.filter((p) => p.paidOn).reduce((s, p) => s + p.net, 0)),
    },
    warnings: {
      unmarkedDays: payslips.filter((p) => (p.data?.attendance?.unmarked ?? 0) > 0).map((p) => ({ name: p.name, days: p.data.attendance.unmarked })),
      noSalary,
      noBank: payslips.filter((p) => !p.hasBank && p.net > 0).map((p) => p.name),
    },
    payslips,
  };
};

export const createRun = async (actor: Actor, body: any) => {
  const month = body?.month;
  if (!isMonth(month)) throw httpError(400, "Choose a month");
  if (month > todayIso().slice(0, 7)) throw httpError(400, "Payroll can't be made for a future month");
  if (await prisma.payrollRun.findUnique({ where: { month } })) throw httpError(409, `Payroll for ${monthLabel(month)} already exists`);
  const run = await prisma.payrollRun.create({ data: { month, createdByUserId: actor.id } });
  await audit(actor, "CREATE_PAYROLL", "PayrollRun", run.id, { month });
  await calculateRun(run.id);
  return getRun(run.id);
};

export const recalculateRun = async (actor: Actor, id: number) => {
  await calculateRun(id);
  await audit(actor, "RECALCULATE_PAYROLL", "PayrollRun", id);
  return getRun(id);
};

export const deleteRun = async (actor: Actor, id: number) => {
  const run = await prisma.payrollRun.findUnique({ where: { id } });
  if (!run) throw httpError(404, "Payroll not found");
  if (run.status !== "DRAFT") throw httpError(409, "Only a draft payroll can be deleted — reopen it first");
  await prisma.payrollRun.delete({ where: { id } });
  await audit(actor, "DELETE_PAYROLL", "PayrollRun", id, { month: run.month });
  return { deleted: true };
};

export const updatePayslip = async (actor: Actor, payslipId: number, body: any) => {
  const p = await prisma.payslip.findUnique({ where: { id: payslipId }, include: { run: true } });
  if (!p) throw httpError(404, "Payslip not found");
  if (p.run.status !== "DRAFT") throw httpError(409, "This payroll is final — reopen it to make changes");
  const data: Record<string, unknown> = {};
  if (body.adjustments !== undefined) data.adjustments = parseAdjustments(body.adjustments);
  if (body.withheld !== undefined) {
    data.withheld = bool(body.withheld, "Withhold");
    data.withheldReason = data.withheld ? text(body.withheldReason, "Reason for withholding", 200) : null;
  }
  await prisma.payslip.update({ where: { id: payslipId }, data: data as any });
  await audit(actor, "UPDATE_PAYSLIP", "Payslip", payslipId, data);
  await calculateRun(p.runId);
  return getRun(p.runId);
};

export const finalizeRun = async (actor: Actor, id: number) => {
  const run = await prisma.payrollRun.findUnique({ where: { id }, include: { payslips: true } });
  if (!run) throw httpError(404, "Payroll not found");
  if (run.status !== "DRAFT") throw httpError(409, "This payroll is already final");
  if (!run.payslips.length) throw httpError(400, "There are no payslips — set salaries first");
  await calculateRun(id); // final numbers from the latest attendance
  const fresh = await prisma.payslip.findMany({ where: { runId: id } });
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.payrollRun.updateMany({ where: { id, status: "DRAFT" }, data: { status: "FINALIZED", finalizedAt: new Date(), finalizedByUserId: actor.id } });
    if (!count) throw httpError(409, "This payroll is already final");
    for (const p of fresh) {
      if (p.withheld) continue;
      const calc = (p.data as any).calc;
      for (const h of calc.holds ?? []) {
        await tx.salaryHold.create({ data: { payslipId: p.id, staffId: p.staffId, ruleId: h.ruleId, label: h.label.replace(/^Held: /, "").replace(/ \(paid in .*\)$/, ""), amount: h.amount, fromMonth: run.month, releaseMonth: h.releaseMonth } });
      }
      const ids = (calc.releases ?? []).map((r: any) => r.holdId);
      if (ids.length) await tx.salaryHold.updateMany({ where: { id: { in: ids }, releasedPayslipId: null }, data: { releasedPayslipId: p.id } });
    }
  });
  await audit(actor, "FINALIZE_PAYROLL", "PayrollRun", id, { month: run.month });
  return getRun(id);
};

export const reopenRun = async (actor: Actor, id: number, reason: unknown) => {
  const why = text(reason, "Reason", 200);
  const run = await prisma.payrollRun.findUnique({ where: { id }, include: { payslips: { select: { id: true, paidOn: true } } } });
  if (!run) throw httpError(404, "Payroll not found");
  if (run.status !== "FINALIZED") throw httpError(409, "This payroll isn't final");
  if (run.payslips.some((p) => p.paidOn)) throw httpError(409, "Some salaries are already marked paid — undo those payments first");
  const ids = run.payslips.map((p) => p.id);
  const releasedElsewhere = await prisma.salaryHold.findFirst({ where: { payslipId: { in: ids }, releasedPayslipId: { not: null } }, include: { releasedPayslip: { include: { run: true } } } });
  if (releasedElsewhere) throw httpError(409, `An amount held in this month was already paid out in ${monthLabel(releasedElsewhere.releasedPayslip!.run.month)} — reopen that payroll first`);
  await prisma.$transaction(async (tx) => {
    await tx.salaryHold.deleteMany({ where: { payslipId: { in: ids } } });
    await tx.salaryHold.updateMany({ where: { releasedPayslipId: { in: ids } }, data: { releasedPayslipId: null } });
    await tx.payrollRun.update({ where: { id }, data: { status: "DRAFT", finalizedAt: null, finalizedByUserId: null } });
  });
  await audit(actor, "REOPEN_PAYROLL", "PayrollRun", id, { month: run.month, reason: why });
  return getRun(id);
};

const PAY_MODES = ["BANK_TRANSFER", "CASH", "CHEQUE", "UPI"];

export const markPaid = async (actor: Actor, runId: number, body: any) => {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  if (!run) throw httpError(404, "Payroll not found");
  if (run.status !== "FINALIZED") throw httpError(409, "Finalize the payroll before recording payments");
  const paidOn = parseDay(body?.paidOn, "Paid on");
  if (paidOn > todayIso()) throw httpError(400, "Payment date can't be in the future");
  if (!PAY_MODES.includes(body?.paymentMode)) throw httpError(400, "Choose how it was paid");
  const ids: number[] = Array.isArray(body?.payslipIds) ? body.payslipIds.map(Number) : [];
  if (!ids.length) throw httpError(400, "Choose whose salary was paid");
  const ref = text(body?.paymentRef, "Reference", 80, false);
  const { count } = await prisma.payslip.updateMany({
    where: { id: { in: ids }, runId, paidOn: null, withheld: false, net: { gt: 0 } },
    data: { paidOn: toDate(paidOn), paymentMode: body.paymentMode, paymentRef: ref, paidByUserId: actor.id },
  });
  await audit(actor, "PAY_SALARIES", "PayrollRun", runId, { ids, paidOn, mode: body.paymentMode, ref, count });
  return { ...(await getRun(runId)), marked: count };
};

export const unmarkPaid = async (actor: Actor, payslipId: number, reason: unknown) => {
  const why = text(reason, "Reason", 200);
  const p = await prisma.payslip.findUnique({ where: { id: payslipId } });
  if (!p || !p.paidOn) throw httpError(404, "No payment recorded for this payslip");
  await prisma.payslip.update({ where: { id: payslipId }, data: { paidOn: null, paymentMode: null, paymentRef: null, paidByUserId: null } });
  await audit(actor, "UNDO_SALARY_PAYMENT", "Payslip", payslipId, { reason: why, was: { paidOn: iso(p.paidOn), mode: p.paymentMode, ref: p.paymentRef } });
  return getRun(p.runId);
};

// ---------------------------------------------------------------------------
// Own payslips, single payslip (print), held amounts
// ---------------------------------------------------------------------------

export const myPayslips = async (actor: Actor) => {
  const staff = await prisma.staff.findUnique({ where: { userId: actor.id }, select: { id: true } });
  if (!staff) return [];
  const rows = await prisma.payslip.findMany({ where: { staffId: staff.id, run: { status: "FINALIZED" } }, include: { run: true }, orderBy: { run: { month: "desc" } } });
  return rows.map((p) => ({ ...shapePayslip(p), month: p.run.month, label: monthLabel(p.run.month) }));
};

export const getPayslip = async (actor: Actor & { role?: string }, id: number) => {
  const p = await prisma.payslip.findUnique({ where: { id }, include: { run: true, staff: { select: { userId: true } } } });
  if (!p) throw httpError(404, "Payslip not found");
  const own = p.staff.userId === actor.id;
  if (!own && actor.role !== "SUPER_ADMIN") throw httpError(404, "Payslip not found");
  if (own && actor.role !== "SUPER_ADMIN" && p.run.status !== "FINALIZED") throw httpError(404, "Payslip not found");
  return { ...shapePayslip(p), month: p.run.month, label: monthLabel(p.run.month), runStatus: p.run.status };
};

export const listHolds = async () => {
  const rows = await prisma.salaryHold.findMany({ include: { payslip: { include: { staff: { select: { user: { select: { name: true } } } } } }, releasedPayslip: { include: { run: true } } }, orderBy: [{ releaseMonth: "asc" }, { id: "asc" }] });
  return rows.map((h) => ({
    id: h.id,
    name: h.payslip.staff.user?.name ?? "—",
    label: h.label,
    amount: Number(h.amount),
    fromMonth: h.fromMonth,
    releaseMonth: h.releaseMonth,
    releasedIn: h.releasedPayslip ? h.releasedPayslip.run.month : null,
  }));
};

// Rows for the Excel exports (register and bank list). Full bank details: Super Admin only.
export const exportRows = async (runId: number) => {
  const run = await prisma.payrollRun.findUnique({
    where: { id: runId },
    include: { payslips: { include: { staff: { select: { employeeCode: true, staffCategory: true, bankName: true, bankAccountNo: true, bankIfsc: true, user: { select: { name: true } } } } } } },
  });
  if (!run) throw httpError(404, "Payroll not found");
  return { run, label: monthLabel(run.month) };
};

export const nextMonthToRun = async () => {
  const last = await prisma.payrollRun.findFirst({ orderBy: { month: "desc" }, select: { month: true } });
  const current = todayIso().slice(0, 7);
  if (!last) return addMonths(current, -1);
  const next = addMonths(last.month, 1);
  return next > current ? current : next;
};
