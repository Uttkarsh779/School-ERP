import { Router, type Response } from "express";
import { authenticateToken, authorizeRoles, type CustomRequest } from "../../middleware/auth";
import { allow } from "../../config/permissions";
import { asyncHandler } from "../../utils/asyncHandler";
import { httpError } from "../../utils/httpError";
import { prisma } from "../../config/prisma";
import { sendWorkbook, type Sheet } from "../exports/workbook";
import * as svc from "./service";

// Payroll: the Super Admin does everything here. Every staff member can read their own
// finalized payslips (/me, /payslips/:id).
const router = Router();
router.use(authenticateToken);

const STAFF_ROLES = ["SUPER_ADMIN", "ADMIN", "PRINCIPAL", "ACCOUNTANT", "TEACHER"];
const idParam = (v: unknown) => {
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0) throw httpError(400, "Invalid id");
  return id;
};
const ok = (res: Response, data: unknown, message?: string) => res.json({ success: true, message, data });

// --- own ---
router.get(
  "/me",
  authorizeRoles(STAFF_ROLES),
  asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.myPayslips(req.user!)))
);
router.get(
  "/payslips/:id",
  authorizeRoles(STAFF_ROLES),
  asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.getPayslip(req.user!, idParam(req.params.id))))
);

// --- Super Admin ---
router.use(allow("payroll"));

router.get("/settings", asyncHandler(async (_req: CustomRequest, res: Response) => ok(res, await svc.getSettings())));
router.put("/settings/rules", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.updateRules(req.user!, req.body ?? {}), "Rules saved")));
router.post("/settings/leave-types", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.createLeaveType(req.user!, req.body ?? {}), "Leave type added")));
router.put("/settings/leave-types/:id", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.updateLeaveType(req.user!, idParam(req.params.id), req.body ?? {}), "Leave type saved")));
router.post("/settings/components", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.createComponent(req.user!, req.body ?? {}), "Component added")));
router.put("/settings/components/:id", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.updateComponent(req.user!, idParam(req.params.id), req.body ?? {}), "Component saved")));
router.post("/settings/hold-rules", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.createHoldRule(req.user!, req.body ?? {}), "Hold rule added")));
router.put("/settings/hold-rules/:id", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.updateHoldRule(req.user!, idParam(req.params.id), req.body ?? {}), "Hold rule saved")));
router.delete("/settings/hold-rules/:id", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.deleteHoldRule(req.user!, idParam(req.params.id)), "Hold rule deleted")));

router.get("/salaries", asyncHandler(async (_req: CustomRequest, res: Response) => ok(res, await svc.listSalaries())));
router.put("/salaries/:staffId", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.setSalary(req.user!, idParam(req.params.staffId), req.body ?? {}), "Salary saved")));
router.delete("/salaries/entry/:id", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.deleteSalary(req.user!, idParam(req.params.id)), "Salary entry removed")));

router.get("/holds", asyncHandler(async (_req: CustomRequest, res: Response) => ok(res, await svc.listHolds())));

router.get(
  "/runs",
  asyncHandler(async (_req: CustomRequest, res: Response) => ok(res, { runs: await svc.listRuns(), nextMonth: await svc.nextMonthToRun() }))
);
router.post("/runs", asyncHandler(async (req: CustomRequest, res: Response) => res.status(201).json({ success: true, message: "Payroll calculated", data: await svc.createRun(req.user!, req.body ?? {}) })));
router.get("/runs/:id", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.getRun(idParam(req.params.id)))));
router.post("/runs/:id/recalculate", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.recalculateRun(req.user!, idParam(req.params.id)), "Recalculated")));
router.post("/runs/:id/finalize", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.finalizeRun(req.user!, idParam(req.params.id)), "Payroll finalized")));
router.post("/runs/:id/reopen", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.reopenRun(req.user!, idParam(req.params.id), req.body?.reason), "Payroll reopened")));
router.delete("/runs/:id", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.deleteRun(req.user!, idParam(req.params.id)), "Draft payroll deleted")));
router.post(
  "/runs/:id/pay",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const r = await svc.markPaid(req.user!, idParam(req.params.id), req.body ?? {});
    ok(res, r, `${r.marked} salar${r.marked === 1 ? "y" : "ies"} marked paid`);
  })
);
router.put("/payslips/:id", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.updatePayslip(req.user!, idParam(req.params.id), req.body ?? {}), "Payslip updated")));
router.post("/payslips/:id/unpay", asyncHandler(async (req: CustomRequest, res: Response) => ok(res, await svc.unmarkPaid(req.user!, idParam(req.params.id), req.body?.reason), "Payment undone")));

// Excel: salary register, and the list for the bank (account numbers in full).
router.get(
  "/runs/:id/export",
  asyncHandler(async (req: CustomRequest, res: Response) => {
    const kind = req.query.kind === "bank" ? "bank" : "register";
    const { run, label } = await svc.exportRows(idParam(req.params.id));
    const slips = [...run.payslips].sort((a, b) => (a.staff.user?.name ?? "").localeCompare(b.staff.user?.name ?? ""));
    let sheets: Sheet[];
    if (kind === "bank") {
      const rows = slips
        .filter((p) => !p.withheld && Number(p.net) > 0)
        .map((p, i) => ({ sn: i + 1, name: p.staff.user?.name, code: p.staff.employeeCode, bank: p.staff.bankName, account: p.staff.bankAccountNo, ifsc: p.staff.bankIfsc, amount: Number(p.net) }));
      sheets = [
        {
          name: "Bank transfer",
          note: `Salary for ${label}. Check account numbers before uploading to the bank.`,
          columns: [
            { header: "S.No.", key: "sn", width: 7, type: "number" },
            { header: "Name", key: "name", width: 28 },
            { header: "Employee code", key: "code", width: 14 },
            { header: "Bank", key: "bank", width: 22 },
            { header: "Account number", key: "account", width: 22, type: "text" },
            { header: "IFSC", key: "ifsc", width: 14 },
            { header: "Amount", key: "amount", width: 12, type: "money" },
          ],
          rows,
        },
      ];
    } else {
      const lineNames = new Set<string>();
      for (const p of slips) for (const l of (p.data as any).calc?.earnings ?? []) lineNames.add(l.label);
      const earnCols = [...lineNames];
      const rows = slips.map((p) => {
        const d = p.data as any;
        const row: Record<string, unknown> = {
          name: p.staff.user?.name,
          code: p.staff.employeeCode,
          paidDays: d.calc?.paidDays,
          lop: d.calc?.lopDays,
          gross: Number(p.gross),
          deductions: Number(p.totalDeductions),
          additions: [...(d.calc?.additions ?? []), ...(d.calc?.releases ?? [])].reduce((s: number, l: any) => s + l.amount, 0),
          net: Number(p.net),
          withheld: p.withheld ? p.withheldReason || "Yes" : "",
          paidOn: p.paidOn,
          mode: p.paymentMode,
          ref: p.paymentRef,
        };
        for (const [i, n] of earnCols.entries()) row[`e${i}`] = (d.calc?.earnings ?? []).find((l: any) => l.label === n)?.amount ?? 0;
        return row;
      });
      sheets = [
        {
          name: "Salary register",
          note: `Salary register for ${label} (${run.status === "FINALIZED" ? "final" : "draft"}).`,
          columns: [
            { header: "Name", key: "name", width: 26 },
            { header: "Code", key: "code", width: 12 },
            { header: "Paid days", key: "paidDays", width: 10, type: "number" },
            { header: "Unpaid days", key: "lop", width: 11, type: "number" },
            ...earnCols.map((n, i) => ({ header: n, key: `e${i}`, width: 14, type: "money" as const })),
            { header: "Gross", key: "gross", width: 12, type: "money" },
            { header: "Additions", key: "additions", width: 12, type: "money" },
            { header: "Deductions (incl. held)", key: "deductions", width: 14, type: "money" },
            { header: "Net pay", key: "net", width: 12, type: "money" },
            { header: "Withheld", key: "withheld", width: 18 },
            { header: "Paid on", key: "paidOn", width: 12, type: "date" },
            { header: "Mode", key: "mode", width: 14 },
            { header: "Reference", key: "ref", width: 16 },
          ],
          rows,
        },
      ];
    }
    await prisma.feeAuditLog.create({ data: { action: kind === "bank" ? "EXPORT_SALARY_BANK_LIST" : "EXPORT_SALARY_REGISTER", entityType: "PayrollRun", entityId: run.id, userId: req.user!.id } });
    await sendWorkbook(res, `${kind === "bank" ? "Salary bank list" : "Salary register"} ${run.month}`, sheets);
  })
);

export default router;
