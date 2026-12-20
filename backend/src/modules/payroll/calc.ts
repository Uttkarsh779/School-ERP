// Payroll arithmetic, kept free of the database so it can be unit tested
// (src/tests/payroll_calc.test.ts). The service loads the data and calls these.
//
// One month for one person:
//   walkMonth()      goes day by day: off days, attendance marks, leave (paid while the yearly
//                    quota lasts, then unpaid), late marks turned into leave days, unpaid days.
//   computePayslip() turns that into money: earnings reduced for unpaid days, deductions,
//                    fines, adjustments, held and released amounts, net.
// Dates are "YYYY-MM-DD" strings (UTC), months "YYYY-MM".

export type DayStatus = "PRESENT" | "LATE" | "HALF_DAY" | "ABSENT" | "LEAVE" | "DUTY";
export const DAY_STATUSES: DayStatus[] = ["PRESENT", "LATE", "HALF_DAY", "ABSENT", "LEAVE", "DUTY"];

export interface AttRec {
  date: string;
  status: DayStatus;
  leaveTypeId: number | null;
  lateFine: boolean;
}

export interface LeaveTypeInfo {
  id: number;
  code: string;
  name: string;
  daysPerYear: number | null; // null = no limit
  isPaid: boolean;
}

export interface Rules {
  payDayBasis: "MONTH_DAYS" | "THIRTY" | "WORKING_DAYS";
  latesPerDay: number; // 0 = late marks never turn into days
  lateLeaveTypeId: number | null;
  lateFineAmount: number;
  unmarkedAs: "PRESENT" | "ABSENT";
}

export interface WeeklyOff {
  sundayOff: boolean;
  offSaturdays: number[]; // which Saturdays of the month (1–5)
}

export interface Holiday {
  startDate: string;
  endDate: string;
  title: string;
}

const DAY = 86_400_000;
export const round2 = (n: number) => Math.round(n * 100) / 100;

export const isMonth = (m: unknown): m is string => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

export const daysOfMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
};

export const monthRange = (month: string) => {
  const days = daysOfMonth(month);
  return { from: days[0], to: days[days.length - 1], days };
};

export const addMonths = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export const monthLabel = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
};

export const isoRange = (from: string, to: string) => {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += DAY) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};

// Staff days off between from and to: weekly offs (staff rules) and holidays for everyone or staff.
export const staffOffDays = (from: string, to: string, weekly: WeeklyOff, holidays: Holiday[]) => {
  const out = new Map<string, string>();
  for (const iso of isoRange(from, to)) {
    const d = new Date(`${iso}T00:00:00Z`);
    const wd = d.getUTCDay();
    if (wd === 0 && weekly.sundayOff) out.set(iso, "Sunday");
    else if (wd === 6) {
      const nth = Math.ceil(d.getUTCDate() / 7);
      if (weekly.offSaturdays.includes(nth)) out.set(iso, `${["", "1st", "2nd", "3rd", "4th", "5th"][nth]} Saturday`);
    }
  }
  for (const h of holidays) {
    const s = h.startDate > from ? h.startDate : from;
    const e = h.endDate < to ? h.endDate : to;
    if (s > e) continue;
    for (const iso of isoRange(s, e)) out.set(iso, h.title);
  }
  return out;
};

export interface MonthWalk {
  days: number; // calendar days in the month
  workingDays: number; // days that aren't off (whole month)
  offDays: number;
  notEmployedDays: number; // calendar days before joining / after leaving
  notEmployedWorkingDays: number;
  present: number;
  late: number;
  halfDay: number;
  absent: number;
  duty: number;
  unmarked: number; // working days with no mark (counted as rules.unmarkedAs)
  leave: Record<string, { name: string; paid: number; unpaid: number }>; // by leave type code
  lateToLeave: number; // days taken from the late leave type
  lateUnpaid: number; // late days with no leave left
  lateFines: number; // late marks with the fine ticked
  unpaidDays: number; // working days not paid (half day = 0.5)
  used: Record<number, number>; // leave used this leave year, after this month (by type id)
}

// Walk one month for one person. `usedBefore` = leave used earlier in the same leave year.
export const walkMonth = (input: {
  month: string;
  off: Map<string, string>;
  joiningDate?: string | null;
  leavingDate?: string | null;
  records: AttRec[];
  types: LeaveTypeInfo[];
  rules: Rules;
  usedBefore: Record<number, number>;
}): MonthWalk => {
  const { month, off, rules } = input;
  const days = daysOfMonth(month);
  const byDate = new Map(input.records.map((r) => [r.date, r]));
  const types = new Map(input.types.map((t) => [t.id, t]));
  const used: Record<number, number> = { ...input.usedBefore };
  const w: MonthWalk = {
    days: days.length,
    workingDays: 0,
    offDays: 0,
    notEmployedDays: 0,
    notEmployedWorkingDays: 0,
    present: 0,
    late: 0,
    halfDay: 0,
    absent: 0,
    duty: 0,
    unmarked: 0,
    leave: {},
    lateToLeave: 0,
    lateUnpaid: 0,
    lateFines: 0,
    unpaidDays: 0,
    used,
  };
  const remaining = (typeId: number) => {
    const t = types.get(typeId);
    if (!t || t.daysPerYear === null) return Infinity;
    return t.daysPerYear - (used[typeId] ?? 0);
  };

  for (const iso of days) {
    const isOff = off.has(iso);
    if (isOff) w.offDays += 1;
    else w.workingDays += 1;
    const employed = (!input.joiningDate || iso >= input.joiningDate) && (!input.leavingDate || iso <= input.leavingDate);
    if (!employed) {
      w.notEmployedDays += 1;
      if (!isOff) w.notEmployedWorkingDays += 1;
      continue;
    }
    if (isOff) continue; // paid day off (a mark on a day off is ignored)
    const r = byDate.get(iso);
    if (!r) {
      w.unmarked += 1;
      if (rules.unmarkedAs === "ABSENT") w.unpaidDays += 1;
      continue;
    }
    switch (r.status) {
      case "PRESENT":
        w.present += 1;
        break;
      case "DUTY":
        w.duty += 1;
        break;
      case "LATE":
        w.late += 1;
        if (r.lateFine) w.lateFines += 1;
        break;
      case "HALF_DAY":
        w.halfDay += 1;
        w.unpaidDays += 0.5;
        break;
      case "ABSENT":
        w.absent += 1;
        w.unpaidDays += 1;
        break;
      case "LEAVE": {
        const t = r.leaveTypeId ? types.get(r.leaveTypeId) : undefined;
        const key = t?.code ?? "OTHER";
        const bucket = (w.leave[key] ??= { name: t?.name ?? "Leave (type not set)", paid: 0, unpaid: 0 });
        if (t && t.isPaid && remaining(t.id) >= 1) {
          used[t.id] = (used[t.id] ?? 0) + 1;
          bucket.paid += 1;
        } else {
          if (t) used[t.id] = (used[t.id] ?? 0) + 1;
          bucket.unpaid += 1;
          w.unpaidDays += 1;
        }
        break;
      }
    }
  }

  // Every N late marks = one day, from the chosen leave type while it lasts, else unpaid.
  if (rules.latesPerDay > 0) {
    const n = Math.floor(w.late / rules.latesPerDay);
    for (let i = 0; i < n; i += 1) {
      if (rules.lateLeaveTypeId && remaining(rules.lateLeaveTypeId) >= 1) {
        used[rules.lateLeaveTypeId] = (used[rules.lateLeaveTypeId] ?? 0) + 1;
        w.lateToLeave += 1;
      } else {
        w.lateUnpaid += 1;
        w.unpaidDays += 1;
      }
    }
  }
  return w;
};

export interface Component {
  id: number;
  name: string;
  kind: "EARNING" | "DEDUCTION";
  calc: "FIXED" | "PERCENT";
  percent: number | null;
  percentOf: "BASIC" | "GROSS" | null;
  maxAmount: number | null;
  prorate: boolean;
  isBasic: boolean;
  order: number;
}

export interface HoldRuleInfo {
  id: number;
  name: string;
  fromDate: string;
  toDate: string;
  releaseMonth: string;
}

export interface Adjustment {
  label: string;
  amount: number;
  kind: "ADD" | "DEDUCT";
}

export interface ReleaseInfo {
  holdId: number;
  label: string;
  fromMonth: string;
  amount: number;
}

export interface Line {
  label: string;
  amount: number;
  full?: number; // before reducing for unpaid days
}

export interface PayslipCalc {
  basisDays: number;
  lopDays: number;
  paidDays: number;
  perDay: number;
  earnings: Line[];
  gross: number;
  additions: Line[];
  deductions: Line[];
  holds: Array<Line & { ruleId: number; releaseMonth: string; days: number }>;
  releases: Array<Line & { holdId: number; fromMonth: string }>;
  totalDeductions: number; // deductions + holds
  net: number; // rounded to the rupee, never below 0
  hasSalary: boolean;
}

export const computePayslip = (input: {
  month: string;
  walk: MonthWalk;
  rules: Rules;
  off: Map<string, string>;
  joiningDate?: string | null;
  leavingDate?: string | null;
  components: Component[];
  amounts: Record<string, number>; // FIXED amounts by component id
  holdRules: HoldRuleInfo[];
  releases: ReleaseInfo[];
  adjustments: Adjustment[];
}): PayslipCalc => {
  const { walk, rules } = input;
  const basisDays = rules.payDayBasis === "THIRTY" ? 30 : rules.payDayBasis === "WORKING_DAYS" ? Math.max(1, walk.workingDays) : walk.days;
  const notEmployed = rules.payDayBasis === "WORKING_DAYS" ? walk.notEmployedWorkingDays : walk.notEmployedDays;
  const lopDays = Math.min(basisDays, walk.unpaidDays + notEmployed);
  const paidDays = Math.max(0, basisDays - lopDays);
  const factor = paidDays / basisDays;

  const comps = [...input.components].sort((a, b) => a.order - b.order || a.id - b.id);
  const fixed = (c: Component) => Number(input.amounts[String(c.id)] ?? 0) || 0;
  const basicComp = comps.find((c) => c.isBasic && c.kind === "EARNING");
  const basicFull = basicComp ? fixed(basicComp) : 0;
  const basicEarned = basicComp ? round2(basicComp.prorate ? basicFull * factor : basicFull) : 0;

  const earnings: Line[] = [];
  for (const c of comps.filter((c) => c.kind === "EARNING")) {
    const full = c.calc === "PERCENT" ? round2((basicFull * (c.percent ?? 0)) / 100) : fixed(c);
    if (!full) continue;
    let amount = c.prorate ? round2(full * factor) : full;
    if (c.maxAmount !== null && amount > c.maxAmount) amount = c.maxAmount;
    earnings.push({ label: c.name, amount, full });
  }
  const gross = round2(earnings.reduce((s, l) => s + l.amount, 0));
  const fullGross = round2(earnings.reduce((s, l) => s + (l.full ?? l.amount), 0));

  const deductions: Line[] = [];
  for (const c of comps.filter((c) => c.kind === "DEDUCTION")) {
    let amount: number;
    if (c.calc === "PERCENT") {
      const base = c.percentOf === "GROSS" ? gross : basicEarned;
      amount = round2((base * (c.percent ?? 0)) / 100);
    } else {
      const full = fixed(c);
      amount = c.prorate ? round2(full * factor) : full;
    }
    if (c.maxAmount !== null && amount > c.maxAmount) amount = c.maxAmount;
    if (amount > 0) deductions.push({ label: c.name, amount });
  }
  if (walk.lateFines > 0 && rules.lateFineAmount > 0) {
    deductions.push({ label: `Late fine (${walk.lateFines} × ₹${rules.lateFineAmount})`, amount: round2(walk.lateFines * rules.lateFineAmount) });
  }

  const additions: Line[] = [];
  for (const a of input.adjustments) {
    const amount = round2(Math.abs(Number(a.amount) || 0));
    if (!amount) continue;
    (a.kind === "DEDUCT" ? deductions : additions).push({ label: a.label, amount });
  }

  const releases = input.releases.map((r) => ({ label: `Released: ${r.label} (held in ${monthLabel(r.fromMonth)})`, amount: round2(r.amount), holdId: r.holdId, fromMonth: r.fromMonth }));

  // Held amounts: the value of the days in each hold rule that fall in this month.
  const perDay = basisDays ? fullGross / basisDays : 0;
  const { from, to } = monthRange(input.month);
  let room = gross + additions.reduce((s, l) => s + l.amount, 0) + releases.reduce((s, l) => s + l.amount, 0) - deductions.reduce((s, l) => s + l.amount, 0);
  const holds: PayslipCalc["holds"] = [];
  for (const h of input.holdRules) {
    const s = [h.fromDate, from, input.joiningDate ?? ""].reduce((a, b) => (b > a ? b : a));
    const e = [h.toDate, to, input.leavingDate ?? "9999-12-31"].reduce((a, b) => (b < a ? b : a));
    if (s > e) continue;
    const dates = isoRange(s, e);
    const days = rules.payDayBasis === "WORKING_DAYS" ? dates.filter((d) => !input.off.has(d)).length : dates.length;
    let amount = round2(perDay * days);
    amount = Math.min(amount, Math.max(0, round2(room)));
    if (amount <= 0) continue;
    room -= amount;
    holds.push({ label: `Held: ${h.name} (paid in ${monthLabel(h.releaseMonth)})`, amount, ruleId: h.id, releaseMonth: h.releaseMonth, days });
  }

  const totalDeductions = round2(deductions.reduce((s, l) => s + l.amount, 0) + holds.reduce((s, l) => s + l.amount, 0));
  const totalAdd = additions.reduce((s, l) => s + l.amount, 0) + releases.reduce((s, l) => s + l.amount, 0);
  const net = Math.max(0, Math.round(gross + totalAdd - totalDeductions));

  return {
    basisDays,
    lopDays: round2(lopDays),
    paidDays: round2(paidDays),
    perDay: round2(perDay),
    earnings,
    gross,
    additions,
    deductions,
    holds,
    releases,
    totalDeductions,
    net,
    hasSalary: fullGross > 0,
  };
};
