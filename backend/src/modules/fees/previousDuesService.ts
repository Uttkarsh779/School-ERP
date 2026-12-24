import { prisma } from "../../config/prisma";
import { httpError } from "../../utils/httpError";
import { billingFromLabel, syncMonthInvoice } from "./billingService";
import { createAuditLog } from "./ledgerService";

// Previous dues = what a student owed in the old fee records before this system started
// billing (FeeBillingSetting.billingFrom). They sit as one "Previous Dues" charge on the bill
// of the month before billingFrom (e.g. December 2026 when billing starts January 2027).
//
// The Super Admin can correct that amount up or down, or add it for a student who has none.
// As with every other fee correction (reversalService), nothing is deleted: the charge keeps
// its payments and waivers, the bill is re-totalled, and the change is written to the fee
// audit log with the reason. The amount can't go below what has already been paid or waived
// on it — cancel the receipt / reverse the waiver first.

const HEAD_CODE = "PREV_DUES";
const MAX_AMOUNT = 1_000_000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const num = (v: unknown) => Number(v ?? 0);
const round2 = (v: number) => Math.round(v * 100) / 100;
const statusFor = (paid: number, net: number) => (net <= 0 || paid >= net ? "PAID" : paid > 0 ? "PARTIALLY_PAID" : "UNPAID");

// The month previous dues are billed on, and their due date (the 10th of the first month
// billed in this system — the same as the January bill).
const duesPeriod = async () => {
  const setting = await prisma.feeBillingSetting.findFirst({ select: { billingFrom: true } });
  const from = setting?.billingFrom;
  if (!from) return null;
  const [y, m] = from.split("-").map(Number);
  const month = m === 1 ? 12 : m - 1;
  const year = m === 1 ? y - 1 : y;
  return { month, year, label: `${MONTHS[month - 1]} ${year}`, billingFrom: billingFromLabel(from), dueDate: new Date(Date.UTC(y, m - 1, 10)) };
};

// An active charge wins over a cancelled one (cancelled = set to ₹0 earlier); newest first.
const findCharge = async (db: any, studentId: number, feeHeadId: number) => {
  const charges = await db.feeCharge.findMany({ where: { studentId, feeHeadId }, orderBy: { id: "desc" } });
  return charges.find((c: any) => c.status !== "CANCELLED" && c.status !== "VOID") ?? charges[0] ?? null;
};

const view = (charge: any, period: Awaited<ReturnType<typeof duesPeriod>>) => {
  const active = charge && charge.status !== "CANCELLED" && charge.status !== "VOID";
  const amount = active ? num(charge.baseAmount) : 0;
  const waived = active ? num(charge.discountAmount) : 0;
  const paid = active ? num(charge.paidAmount) : 0;
  return {
    configured: !!period,
    billingFrom: period?.billingFrom ?? null,
    billedOn: charge ? `${MONTHS[charge.billingMonth - 1]} ${charge.billingYear}` : period?.label ?? null,
    chargeId: active ? charge.id : null,
    amount,
    waived,
    paid,
    outstanding: active ? Math.max(0, round2(num(charge.netAmount) - paid)) : 0,
    // The lowest amount it can be set to without cancelling a receipt or reversing a waiver.
    minimum: round2(paid + waived),
  };
};

export const getPreviousDues = async (studentId: number) => {
  const [period, head] = await Promise.all([duesPeriod(), prisma.feeHead.findUnique({ where: { code: HEAD_CODE } })]);
  const charge = head ? await findCharge(prisma, studentId, head.id) : null;
  return view(charge, period);
};

// Checks an amount typed for previous dues; returns it as a number.
export const parseDuesAmount = (rawAmount: unknown) => {
  const amount = Number(rawAmount);
  if (rawAmount === "" || rawAmount === null || rawAmount === undefined || !Number.isFinite(amount) || amount < 0) throw httpError(400, "Enter the previous dues amount (0 or more)");
  if (amount > MAX_AMOUNT) throw httpError(400, "That amount is too large — please check it");
  if (round2(amount) !== amount) throw httpError(400, "Use at most 2 decimal places");
  return amount;
};

export const getDuesPeriod = duesPeriod;
export const getDuesHead = async (db: any = prisma) =>
  (await db.feeHead.findUnique({ where: { code: HEAD_CODE } })) ??
  db.feeHead.create({ data: { code: HEAD_CODE, name: "Previous Dues", isRecurring: false, allowPartialPayment: true, description: "Dues carried in from the old fee records" } });

// Current previous dues of several students at once (for the class sheet).
export const previousDuesFor = async (studentIds: number[]) => {
  const [period, head] = await Promise.all([duesPeriod(), prisma.feeHead.findUnique({ where: { code: HEAD_CODE } })]);
  const out = new Map<number, ReturnType<typeof view>>();
  const charges = head && studentIds.length ? await prisma.feeCharge.findMany({ where: { studentId: { in: studentIds }, feeHeadId: head.id }, orderBy: { id: "desc" } }) : [];
  for (const id of studentIds) {
    const mine = charges.filter((c: any) => c.studentId === id);
    const charge = mine.find((c: any) => c.status !== "CANCELLED" && c.status !== "VOID") ?? mine[0] ?? null;
    out.set(id, view(charge, period));
  }
  return out;
};

// Sets one student's previous dues inside the caller's transaction. Throws (409) when the
// amount is below what's already paid or waived. Returns what to write to the fee audit log.
export const setPreviousDuesTx = async (
  tx: any,
  actor: { id: number },
  student: { id: number; admissionNo: string; name: string; sessionId: number },
  head: { id: number },
  period: NonNullable<Awaited<ReturnType<typeof duesPeriod>>>,
  amount: number,
  reason: string
) => {
  const studentId = student.id;
  const charge = await findCharge(tx, studentId, head.id);
  const before = view(charge, period);
  if (amount === before.amount && charge && charge.status !== "CANCELLED") return null; // no change
  if (!charge && amount === 0) return null;
  if (amount < before.minimum) {
    throw httpError(
      409,
      `₹${before.minimum} of the previous dues has already been ${before.paid && before.waived ? "paid or waived" : before.paid ? "paid" : "waived"}, so the amount can't be less than that. Cancel the receipt or reverse the waiver first.`
    );
  }

  let saved: any;
  if (!charge) {
    saved = await tx.feeCharge.create({
      data: {
        studentId,
        feeHeadId: head.id,
        sessionId: student.sessionId,
        billingMonth: period.month,
        billingYear: period.year,
        dueDate: period.dueDate,
        baseAmount: amount,
        netAmount: amount,
        status: "UNPAID",
      },
    });
  } else if (amount === 0) {
    // Nothing paid or waived (checked above): cancel the charge, keeping the record.
    saved = await tx.feeCharge.update({ where: { id: charge.id }, data: { status: "CANCELLED" } });
  } else {
    // Reactivating a cancelled charge starts it fresh; otherwise only the base moves and
    // waivers / late fee already on it stay as they are.
    const wasCancelled = charge.status === "CANCELLED" || charge.status === "VOID";
    const net = wasCancelled ? amount : round2(num(charge.netAmount) + (amount - num(charge.baseAmount)));
    const paid = wasCancelled ? 0 : num(charge.paidAmount);
    saved = await tx.feeCharge.update({
      where: { id: charge.id },
      data: {
        baseAmount: amount,
        netAmount: net,
        ...(wasCancelled ? { discountAmount: 0, lateFeeAmount: 0, paidAmount: 0 } : {}),
        status: statusFor(paid, net),
      },
    });
  }

  // Keep the bill in step: the line amount, then the bill totals.
  await tx.invoiceItem.updateMany({ where: { feeChargeId: saved.id }, data: { amount } });
  const invoice = await syncMonthInvoice(tx, student, saved.sessionId, saved.billingMonth, saved.billingYear);
  if (invoice?.status !== "CANCELLED" && invoice?.cancelledAt) {
    await tx.invoice.update({ where: { id: invoice.id }, data: { cancelledAt: null, cancelledByUserId: null, cancelReason: null } });
  }
  if (!invoice) {
    // No other charges left on that month's bill: cancel the bill too.
    await tx.invoice.updateMany({
      where: { studentId, sessionId: saved.sessionId, items: { some: { feeChargeId: saved.id } }, status: { not: "CANCELLED" } },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelledByUserId: actor.id, cancelReason: `Previous dues set to ₹0: ${reason}` },
    });
  }
  return {
    before: before.amount,
    audit: {
      action: "EDIT_PREVIOUS_DUES",
      entityType: "FeeCharge",
      entityId: saved.id,
      userId: actor.id,
      oldValues: { student: `${student.admissionNo} ${student.name}`, amount: before.amount },
      newValues: { amount, reason },
    },
  };
};

export const setPreviousDues = async (actor: { id: number }, studentId: number, rawAmount: unknown, rawReason: unknown) => {
  const reason = typeof rawReason === "string" ? rawReason.trim().slice(0, 300) : "";
  if (reason.length < 3) throw httpError(400, "Please give a reason (at least 3 characters)");
  const amount = parseDuesAmount(rawAmount);

  const period = await duesPeriod();
  if (!period) throw httpError(409, "Set 'Bill fees in this system from' in Fees → Billing settings first, so the system knows which month previous dues belong to.");

  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: { id: true, admissionNo: true, name: true, classSection: { select: { sessionId: true } } },
  });
  if (!student) throw httpError(404, "Student not found");
  const head = await getDuesHead();

  const current = await getPreviousDues(studentId);
  if (amount === current.amount && current.chargeId) throw httpError(409, `Previous dues are already ₹${amount}`);
  if (!current.chargeId && amount === 0) throw httpError(409, "This student has no previous dues to remove");

  const result = await prisma.$transaction((tx: any) =>
    setPreviousDuesTx(tx, actor, { id: student.id, admissionNo: student.admissionNo, name: student.name, sessionId: student.classSection.sessionId }, head, period, amount, reason)
  );
  if (result) await createAuditLog(result.audit);
  return getPreviousDues(studentId);
};
