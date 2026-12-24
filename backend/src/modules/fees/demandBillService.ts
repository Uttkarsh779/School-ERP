import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";
import { classRank } from "../sessions/rolloverService";
import { periodCodeFor } from "./billingService";
import { loadRules, num, withLateFees } from "./lateFeeService";
import { placeName } from "../transport/transportZoneService";

// Demand bills: what each student owes for one month, printed class-wise (3 to an A4 page).
//   current   = this month's charges (each fee head, after concessions) minus anything already paid on them
//   back dues = every earlier charge still open, from any session (opening "previous dues" included)
//   late fine = what the late-fee rule has accrued so far on the open charges, as of today
//   advance   = unused advance payments, taken off the total
// Students are included when they have a charge this month or back dues; `billed` tells the
// office when this month's bill hasn't been generated for a student yet.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const OPEN = ["UNPAID", "PARTIALLY_PAID"];
const SKIP = ["CANCELLED", "VOID"];
const r2 = (v: number) => Math.round(v * 100) / 100;
const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12 };
// classRank handles "Class 4", "UKG", "Nursery"…; bare Roman names ("IV") fall back here.
const rankOf = (name: string) => classRank(name) ?? (ROMAN[name.trim().toUpperCase()] ? 100 + ROMAN[name.trim().toUpperCase()] : 999);

export interface DemandBillLine {
  head: string;
  amount: number;
}

export interface DemandBill {
  studentId: number;
  name: string;
  admissionNo: string;
  rollNo: string;
  className: string;
  section: string;
  fatherName: string | null;
  mobile: string | null;
  village: string | null;
  invoiceNumber: string | null;
  billed: boolean;
  dueDate: string;
  lines: DemandBillLine[];
  currentTotal: number;
  currentPaid: number;
  backDues: number;
  backDuesUpTo: string | null; // e.g. "December 2026"
  lateFee: number;
  advance: number;
  totalPayable: number;
}

export interface DemandBillBatch {
  period: { month: number; year: number; label: string; code: string };
  sessionName: string;
  lateFeeNote: string | null;
  // A due date only matters once a late-fine rule exists; until then bills don't print one.
  showDueDate: boolean;
  bills: DemandBill[];
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

const lateFeeNote = (rule: any) => {
  if (!rule) return null;
  const amount = num(rule.amount);
  if (rule.fineAfterDay) {
    const by = `by the ${ordinal(rule.fineAfterDay)} of the month`;
    if (rule.feeType === "FIXED") return amount > 0 ? `A late fine of ₹${amount} applies if not paid ${by}.` : null;
    if (rule.feeType === "DAILY") return amount > 0 ? `A late fine of ₹${amount} per day applies if not paid ${by}.` : null;
    return `A late fine applies if not paid ${by}.`;
  }
  const after = rule.gracePeriodDays > 0 ? `${rule.gracePeriodDays} day(s) after the due date` : "after the due date";
  if (rule.feeType === "FIXED") return amount > 0 ? `A late fine of ₹${amount} applies if not paid within ${after}.` : null;
  if (rule.feeType === "DAILY") return amount > 0 ? `A late fine of ₹${amount} per day applies from ${after}.` : null;
  return `A late fine applies if not paid within ${after}.`;
};

export const getDemandBills = async (query: { sessionId?: unknown; month?: unknown; year?: unknown; classSectionId?: unknown }): Promise<DemandBillBatch> => {
  const month = Number(query.month);
  const year = Number(query.year);
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000) {
    throw httpError(400, "Choose a valid month and year");
  }
  const session = query.sessionId
    ? await prisma.academicSession.findUnique({ where: { id: Number(query.sessionId) } })
    : await prisma.academicSession.findFirst({ where: { isCurrent: true } });
  if (!session) throw httpError(404, "Session not found");
  const classSectionId = query.classSectionId ? Number(query.classSectionId) : null;

  const students = await prisma.student.findMany({
    where: {
      isActive: true,
      classSection: { sessionId: session.id },
      ...(classSectionId ? { classSectionId } : {}),
    },
    include: {
      classSection: true,
      transportAssignments: { where: { status: "ACTIVE" }, include: { village: true }, orderBy: { startDate: "desc" }, take: 1 },
    },
  });
  const ids = students.map((s: any) => s.id);
  const periodIndex = year * 12 + month;
  const code = periodCodeFor(month, year);

  // Every charge up to and including this month that isn't cancelled.
  const charges = ids.length
    ? await prisma.feeCharge.findMany({
        where: {
          studentId: { in: ids },
          status: { notIn: SKIP as any },
          OR: [{ billingYear: { lt: year } }, { billingYear: year, billingMonth: { lte: month } }],
        },
        include: { feeHead: true },
        orderBy: [{ billingYear: "asc" }, { billingMonth: "asc" }, { id: "asc" }],
      })
    : [];
  const openCharges = charges.filter((c: any) => OPEN.includes(c.status));
  const withFees = await withLateFees(prisma, openCharges as any[]);
  const lateById = new Map<number, number>(withFees.map((w: any) => [w.charge.id, w.lateFee]));

  const [invoices, advances, settings, rules] = await Promise.all([
    ids.length
      ? prisma.invoice.findMany({ where: { studentId: { in: ids }, sessionId: session.id, collectionPeriodCode: code, status: { notIn: SKIP as any } } })
      : [],
    ids.length
      ? prisma.advancePayment.groupBy({ by: ["studentId"], where: { studentId: { in: ids }, status: "AVAILABLE" }, _sum: { remainingAmount: true } })
      : [],
    prisma.feeBillingSetting.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} }),
    loadRules(prisma, [session.id]),
  ]);
  const invoiceBy = new Map<number, any>(invoices.map((i: any) => [i.studentId, i]));
  const advanceBy = new Map<number, number>(advances.map((a: any) => [a.studentId, num(a._sum.remainingAmount)]));
  const chargesBy = new Map<number, any[]>();
  for (const c of charges) {
    if (!chargesBy.has(c.studentId)) chargesBy.set(c.studentId, []);
    chargesBy.get(c.studentId)!.push(c);
  }
  const defaultDue = new Date(Date.UTC(year, month - 1, settings.dueDay));

  const bills: DemandBill[] = [];
  for (const s of students as any[]) {
    const mine = chargesBy.get(s.id) ?? [];
    const current = mine.filter((c) => c.billingYear * 12 + c.billingMonth === periodIndex);
    const earlier = mine.filter((c) => c.billingYear * 12 + c.billingMonth < periodIndex && OPEN.includes(c.status));

    // One line per fee head this month (a head can only be charged once a month, but merge to be safe).
    const byHead = new Map<string, number>();
    for (const c of current) {
      const head = c.feeHead?.name ?? "Fee";
      byHead.set(head, (byHead.get(head) ?? 0) + num(c.baseAmount) - num(c.discountAmount));
    }
    const lines = [...byHead.entries()].map(([head, amount]) => ({ head, amount: r2(amount) })).filter((l) => l.amount !== 0);
    const currentTotal = r2(lines.reduce((t, l) => t + l.amount, 0));
    const currentPaid = r2(current.reduce((t, c) => t + num(c.paidAmount), 0));

    const backDues = r2(earlier.reduce((t, c) => t + Math.max(0, num(c.baseAmount) - num(c.discountAmount) - num(c.paidAmount)), 0));
    // Late fine on every open charge (back months and this month), net of what's already been
    // paid towards fines: a charge's payments go to its base first.
    const lateFee = r2(
      [...earlier, ...current.filter((c) => OPEN.includes(c.status))].reduce((t, c) => {
        const base = num(c.baseAmount) - num(c.discountAmount);
        const fine = lateById.get(c.id) ?? num(c.lateFeeAmount);
        const finePaid = Math.max(0, num(c.paidAmount) - base);
        return t + Math.max(0, fine - finePaid);
      }, 0)
    );
    const lastEarlier = earlier[earlier.length - 1];
    const advance = r2(advanceBy.get(s.id) ?? 0);
    const totalPayable = r2(Math.max(0, currentTotal - currentPaid + backDues + lateFee - advance));
    if (!current.length && backDues <= 0) continue;

    const invoice = invoiceBy.get(s.id);
    const due = invoice?.dueDate ?? current.reduce((d: Date | null, c: any) => (!d || c.dueDate < d ? c.dueDate : d), null) ?? defaultDue;
    const village = placeName(s.transportAssignments?.[0]);

    bills.push({
      studentId: s.id,
      name: s.name,
      admissionNo: s.admissionNo,
      rollNo: s.rollNo,
      className: s.classSection?.className ?? "",
      section: s.classSection?.section ?? "",
      fatherName: s.fatherName ?? null,
      mobile: s.fatherContact || s.contactNumber || s.motherContact || null,
      village,
      invoiceNumber: invoice?.invoiceNumber ?? null,
      billed: current.length > 0,
      dueDate: new Date(due).toISOString(),
      lines,
      currentTotal,
      currentPaid,
      backDues,
      backDuesUpTo: lastEarlier ? `${MONTHS[lastEarlier.billingMonth - 1]} ${lastEarlier.billingYear}` : null,
      lateFee,
      advance,
      totalPayable,
    });
  }

  const rollNum = (r: string) => {
    const n = parseInt(r, 10);
    return Number.isNaN(n) ? Number.MAX_SAFE_INTEGER : n;
  };
  bills.sort(
    (a, b) =>
      rankOf(a.className) - rankOf(b.className) ||
      a.className.localeCompare(b.className) ||
      a.section.localeCompare(b.section) ||
      rollNum(a.rollNo) - rollNum(b.rollNo) ||
      a.name.localeCompare(b.name)
  );

  const note = lateFeeNote(rules.get(session.id) ?? null);
  return {
    period: { month, year, label: `${MONTHS[month - 1]} ${year}`, code },
    sessionName: session.name,
    lateFeeNote: note,
    showDueDate: note !== null,
    bills,
  };
};
