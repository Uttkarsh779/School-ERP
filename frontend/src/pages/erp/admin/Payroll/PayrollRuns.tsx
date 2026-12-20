import { useState } from "react";
import { toast } from "react-toastify";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Input, Modal, Select, Spinner, StatCard, Table } from "../../../../components/ui";
import type { TableColumn } from "../../../../components/ui";
import { useGetPublicWebsiteDataQuery } from "../../../../store/api/cms.api";
import {
  CATEGORY_LABEL,
  errorText,
  inr,
  monthName,
  todayLocal,
  useCreatePayrollRunMutation,
  useDeleteRunMutation,
  useDownloadPayrollExcelMutation,
  useFinalizeRunMutation,
  useGetPayrollRunQuery,
  useGetPayrollRunsQuery,
  useMarkPaidMutation,
  useRecalculateRunMutation,
  useReopenRunMutation,
  useUnmarkPaidMutation,
  useUpdatePayslipMutation,
  type Adjustment,
  type Payslip,
  type PayrollRunDetail,
  type RunListItem,
} from "../../../../store/api/staffPayroll.api";
import { printPayslips } from "../../../../components/shared/Print/payslipPrint";
import FilterBar from "../../../../components/shared/Filters/FilterBar";
import { categoryOptions, matchText } from "../../../../components/shared/Filters/filterUtils";
import s from "./Payroll.module.css";

// Monthly payroll: make a draft for a month, check and adjust, finalize (locks that month's
// attendance and records held salary), print slips, download the bank list, record payments.

const statusBadge = (p: Payslip) =>
  p.withheld ? <Badge tone="danger">Withheld</Badge> : p.paidOn ? <Badge tone="success">Paid</Badge> : p.net > 0 ? <Badge tone="warning">To pay</Badge> : <Badge tone="neutral">Nothing to pay</Badge>;

// ---------------------------------------------------------------------------
// One payslip: breakdown, adjustments, withhold
// ---------------------------------------------------------------------------

const PayslipModal = ({ slip, run, onClose }: { slip: Payslip; run: PayrollRunDetail; onClose: () => void }) => {
  const draft = run.status === "DRAFT";
  const [adjustments, setAdjustments] = useState<Adjustment[]>(slip.adjustments ?? []);
  const [withheld, setWithheld] = useState(slip.withheld);
  const [reason, setReason] = useState(slip.withheldReason ?? "");
  const [update, { isLoading }] = useUpdatePayslipMutation();
  const [unpay, { isLoading: undoing }] = useUnmarkPaidMutation();
  const [undoReason, setUndoReason] = useState("");
  const { data: site } = useGetPublicWebsiteDataQuery();
  const c = slip.data.calc;
  const a = slip.data.attendance;

  const save = async () => {
    const clean = adjustments.filter((x) => x.label.trim() && Number(x.amount) > 0).map((x) => ({ ...x, label: x.label.trim(), amount: Number(x.amount) }));
    if (withheld && !reason.trim()) return toast.error("Give the reason for withholding the salary");
    try {
      await update({ id: slip.id, adjustments: clean, withheld, withheldReason: withheld ? reason.trim() : undefined }).unwrap();
      toast.success("Payslip updated");
      onClose();
    } catch (e) {
      toast.error(errorText(e, "Couldn't update the payslip"));
    }
  };

  const Lines = ({ title, rows }: { title: string; rows: Array<{ label: string; amount: number; full?: number }> }) => (
    <table className={s.lines}>
      <thead>
        <tr>
          <th>{title}</th>
          <th>₹</th>
        </tr>
      </thead>
      <tbody>
        {rows.length ? (
          rows.map((l, i) => (
            <tr key={i}>
              <td>
                {l.label}
                {l.full !== undefined && l.full !== l.amount && <div className={s.muted}>of {inr(l.full)}</div>}
              </td>
              <td>{inr(l.amount)}</td>
            </tr>
          ))
        ) : (
          <tr>
            <td className={s.muted}>None</td>
            <td />
          </tr>
        )}
      </tbody>
    </table>
  );

  return (
    <Modal title={`${slip.name} · ${run.label}`} size="lg" onClose={onClose}>
      <div style={{ display: "grid", gap: "1rem" }}>
        <div className={s.facts}>
          <div>
            Paid days<strong>{c.paidDays} / {c.basisDays}</strong>
          </div>
          <div>
            Present<strong>{a.present + a.duty}</strong>
          </div>
          <div>
            Late<strong>{a.late}</strong>
            {a.lateToLeave ? <span className={s.muted}>{a.lateToLeave} day from leave</span> : a.lateUnpaid ? <span className={s.muted}>{a.lateUnpaid} unpaid day</span> : null}
          </div>
          <div>
            Absent / half day<strong>{a.absent} / {a.halfDay}</strong>
          </div>
          <div>
            Leave
            <strong>{Object.values(a.leave).reduce((x, l) => x + l.paid + l.unpaid, 0)}</strong>
            {Object.entries(a.leave).map(([code, l]) => (
              <span key={code} className={s.muted}>
                {code}: {l.paid} paid{l.unpaid ? `, ${l.unpaid} unpaid` : ""}{" "}
              </span>
            ))}
          </div>
          <div>
            Not marked<strong>{a.unmarked}</strong>
          </div>
        </div>
        {a.unmarked > 0 && <div className={s.banner}>{a.unmarked} working day(s) have no attendance mark — counted as set in the payroll rules. Fill the register and recalculate if that's wrong.</div>}

        <div className={s.breakdown}>
          <div style={{ display: "grid", gap: "0.75rem" }}>
            <Lines title="Earnings" rows={c.earnings} />
            {(c.additions.length > 0 || c.releases.length > 0) && <Lines title="Additions" rows={[...c.additions, ...c.releases]} />}
          </div>
          <div style={{ display: "grid", gap: "0.75rem" }}>
            <Lines title="Deductions" rows={c.deductions} />
            {c.holds.length > 0 && <Lines title="Held (paid later)" rows={c.holds} />}
          </div>
        </div>
        <div className={s.netBox}>
          <span>Net pay{slip.withheld ? " (withheld)" : ""}</span>
          <strong>{inr(slip.withheld ? 0 : c.net)}</strong>
        </div>
        {slip.paidOn && (
          <div className={`${s.banner} ${s.bannerInfo}`}>
            Paid on {slip.paidOn} · {slip.paymentMode?.replace("_", " ").toLowerCase()}
            {slip.paymentRef ? ` · ${slip.paymentRef}` : ""}
          </div>
        )}

        {draft && (
          <Card title="Adjustments for this month" subtitle="Incentives, arrears, advance recovery, other deductions — each with a short name.">
            <div style={{ display: "grid", gap: "0.5rem" }}>
              {adjustments.map((x, i) => (
                <div key={i} className={s.adjRow}>
                  <select value={x.kind} onChange={(e) => setAdjustments(adjustments.map((y, j) => (j === i ? { ...y, kind: e.target.value as Adjustment["kind"] } : y)))}>
                    <option value="ADD">Add</option>
                    <option value="DEDUCT">Deduct</option>
                  </select>
                  <input placeholder="e.g. Incentive — admissions" maxLength={80} value={x.label} onChange={(e) => setAdjustments(adjustments.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} />
                  <input type="number" min={0} step="0.01" placeholder="Amount" value={x.amount || ""} onChange={(e) => setAdjustments(adjustments.map((y, j) => (j === i ? { ...y, amount: Number(e.target.value) } : y)))} />
                  <Button size="sm" variant="ghost" onClick={() => setAdjustments(adjustments.filter((_, j) => j !== i))}>
                    Remove
                  </Button>
                </div>
              ))}
              <div>
                <Button size="sm" variant="outline" onClick={() => setAdjustments([...adjustments, { kind: "ADD", label: "", amount: 0 }])}>
                  + Add adjustment
                </Button>
              </div>
              <label className={s.check}>
                <input type="checkbox" checked={withheld} onChange={(e) => setWithheld(e.target.checked)} />
                <span>
                  <strong>Withhold this month's salary</strong>
                  <span className={s.help} style={{ display: "block" }}>
                    E.g. left mid-session without notice. Nothing is paid and no amount is held for later.
                  </span>
                </span>
              </label>
              {withheld && <Input label="Reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />}
            </div>
          </Card>
        )}

        <div className={s.actions}>
          <Button variant="outline" onClick={() => printPayslips([slip], { monthLabel: run.label, school: site?.settings })}>
            Print slip
          </Button>
          {slip.paidOn && (
            <>
              <Input aria-label="Reason for undoing" placeholder="Reason for undoing the payment" value={undoReason} onChange={(e) => setUndoReason(e.target.value)} />
              <Button
                variant="danger"
                isLoading={undoing}
                onClick={async () => {
                  if (!undoReason.trim()) return toast.error("Give a reason");
                  try {
                    await unpay({ id: slip.id, reason: undoReason.trim() }).unwrap();
                    toast.success("Payment undone");
                    onClose();
                  } catch (e) {
                    toast.error(errorText(e, "Couldn't undo"));
                  }
                }}
              >
                Undo payment
              </Button>
            </>
          )}
          {draft && (
            <Button onClick={save} isLoading={isLoading}>
              Save and recalculate
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
};

// ---------------------------------------------------------------------------
// Record payments
// ---------------------------------------------------------------------------

const PayModal = ({ run, onClose }: { run: PayrollRunDetail; onClose: () => void }) => {
  const payable = run.payslips.filter((p) => !p.paidOn && !p.withheld && p.net > 0);
  const [picked, setPicked] = useState<number[]>(payable.map((p) => p.id));
  const [paidOn, setPaidOn] = useState(todayLocal());
  const [mode, setMode] = useState("BANK_TRANSFER");
  const [ref, setRef] = useState("");
  const [find, setFind] = useState("");
  const [pay, { isLoading }] = useMarkPaidMutation();
  const total = payable.filter((p) => picked.includes(p.id)).reduce((t, p) => t + p.net, 0);

  return (
    <Modal title={`Record salary payment · ${run.label}`} size="md" onClose={onClose}>
      {payable.length === 0 ? (
        <EmptyState title="Nothing left to pay" description="Every payslip is paid, withheld or zero." />
      ) : (
        <div style={{ display: "grid", gap: "0.9rem" }}>
          <div className={s.formGrid}>
            <Input label="Paid on" type="date" max={todayLocal()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
            <Select
              label="How"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              options={[
                { label: "Bank transfer", value: "BANK_TRANSFER" },
                { label: "Cash", value: "CASH" },
                { label: "Cheque", value: "CHEQUE" },
                { label: "UPI", value: "UPI" },
              ]}
            />
            <Input label="Reference (optional)" placeholder="Batch / UTR / cheque no." value={ref} maxLength={80} onChange={(e) => setRef(e.target.value)} />
          </div>
          <div className={s.spread}>
            <span className={s.muted}>
              {picked.length} of {payable.length} selected · {inr(total)}
            </span>
            <Button size="sm" variant="ghost" onClick={() => setPicked(picked.length === payable.length ? [] : payable.map((p) => p.id))}>
              {picked.length === payable.length ? "Select none" : "Select all"}
            </Button>
          </div>
          {payable.length > 6 && <Input aria-label="Find a person" type="search" placeholder="Find a person" value={find} onChange={(e) => setFind(e.target.value)} />}
          <div className={s.pickList}>
            {payable.filter((p) => matchText(find, p.name, p.employeeCode)).map((p) => (
              <label key={p.id}>
                <span>
                  <input type="checkbox" checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} /> {p.name}
                </span>
                <span className={s.money}>{inr(p.net)}</span>
              </label>
            ))}
          </div>
          <div className={s.actions}>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              isLoading={isLoading}
              disabled={!picked.length}
              onClick={async () => {
                try {
                  const r = await pay({ runId: run.id, payslipIds: picked, paidOn, paymentMode: mode, paymentRef: ref.trim() || undefined }).unwrap();
                  toast.success(`${r.marked} salar${r.marked === 1 ? "y" : "ies"} marked paid`);
                  onClose();
                } catch (e) {
                  toast.error(errorText(e, "Couldn't record the payment"));
                }
              }}
            >
              Mark {picked.length} paid
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
};

// ---------------------------------------------------------------------------
// One month
// ---------------------------------------------------------------------------

const RunDetail = ({ id, onBack }: { id: number; onBack: () => void }) => {
  const { data: run, isLoading, isFetching } = useGetPayrollRunQuery(id);
  const [recalc, { isLoading: recalculating }] = useRecalculateRunMutation();
  const [finalize, { isLoading: finalizing }] = useFinalizeRunMutation();
  const [reopen, { isLoading: reopening }] = useReopenRunMutation();
  const [remove, { isLoading: deleting }] = useDeleteRunMutation();
  const [download, { isLoading: downloading }] = useDownloadPayrollExcelMutation();
  const { data: site } = useGetPublicWebsiteDataQuery();
  const [open, setOpen] = useState<Payslip | null>(null);
  const [confirm, setConfirm] = useState<"finalize" | "delete" | null>(null);
  const [paying, setPaying] = useState(false);
  const [reopenReason, setReopenReason] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [pf, setPf] = useState("");

  if (isLoading || !run) return <Spinner />;
  const shown = run.payslips.filter(
    (p) =>
      matchText(q, p.name, p.employeeCode) &&
      (!cat || p.category === cat) &&
      (!pf ||
        (pf === "PAID" && !!p.paidOn) ||
        (pf === "UNPAID" && !p.paidOn && !p.withheld) ||
        (pf === "WITHHELD" && p.withheld) ||
        (pf === "ADJUSTED" && (p.adjustments?.length ?? 0) > 0) ||
        (pf === "HELD" && p.data.calc.holds.length > 0) ||
        (pf === "LOP" && p.data.calc.paidDays < p.data.calc.basisDays))
  );
  const draft = run.status === "DRAFT";
  const act = async (fn: () => Promise<unknown>, okMsg: string, fail: string) => {
    try {
      await fn();
      toast.success(okMsg);
    } catch (e) {
      toast.error(errorText(e, fail));
    }
  };

  const columns: TableColumn<Payslip>[] = [
    {
      key: "name",
      label: "Name",
      render: (p) => (
        <div>
          <strong>{p.name}</strong>
          <div className={s.muted}>{[p.employeeCode, CATEGORY_LABEL[p.category ?? ""] ?? p.category].filter(Boolean).join(" · ")}</div>
        </div>
      ),
    },
    { key: "days", label: "Paid days", render: (p) => `${p.data.calc.paidDays} / ${p.data.calc.basisDays}` },
    { key: "gross", label: "Gross", render: (p) => <span className={s.money}>{inr(p.gross)}</span> },
    { key: "ded", label: "Deductions", render: (p) => <span className={s.money}>{inr(p.totalDeductions)}</span> },
    {
      key: "net",
      label: "Net pay",
      render: (p) => (
        <span className={s.money}>
          <strong>{inr(p.net)}</strong>
          {p.data.calc.holds.length > 0 && <div className={s.muted}>held {inr(p.data.calc.holds.reduce((t, h) => t + h.amount, 0))}</div>}
          {p.data.calc.releases.length > 0 && <div className={s.muted}>incl. released {inr(p.data.calc.releases.reduce((t, h) => t + h.amount, 0))}</div>}
        </span>
      ),
    },
    { key: "status", label: "Status", render: statusBadge },
    {
      key: "actions",
      label: "",
      render: (p) => (
        <Button size="sm" variant="outline" onClick={() => setOpen(p)}>
          {draft ? "Open / adjust" : "Open"}
        </Button>
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div className={s.spread}>
        <div className={s.row} style={{ alignItems: "center" }}>
          <Button variant="ghost" size="sm" onClick={onBack}>
            ← All months
          </Button>
          <h2 style={{ margin: 0, fontSize: "1.25rem" }}>Payroll · {run.label}</h2>
          <Badge tone={draft ? "warning" : "success"}>{draft ? "Draft" : "Final"}</Badge>
          {isFetching && <span className={s.muted}>Updating…</span>}
        </div>
        <div className={s.row}>
          {draft ? (
            <>
              <Button variant="outline" size="sm" isLoading={recalculating} onClick={() => act(() => recalc(run.id).unwrap(), "Recalculated from the latest attendance and salaries", "Couldn't recalculate")}>
                Recalculate
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirm("delete")}>
                Delete draft
              </Button>
              <Button size="sm" onClick={() => setConfirm("finalize")}>
                Finalize
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={() => setReopenReason("")}>
                Reopen
              </Button>
              <Button size="sm" onClick={() => setPaying(true)}>
                Record payment
              </Button>
            </>
          )}
          <Button variant="outline" size="sm" onClick={() => printPayslips(run.payslips, { monthLabel: run.label, school: site?.settings })}>
            Print all slips
          </Button>
          <Button variant="outline" size="sm" isLoading={downloading} onClick={() => act(() => download({ runId: run.id, kind: "register" }).unwrap(), "Salary register downloaded", "Couldn't download")}>
            Excel register
          </Button>
          <Button variant="outline" size="sm" isLoading={downloading} onClick={() => act(() => download({ runId: run.id, kind: "bank" }).unwrap(), "Bank list downloaded", "Couldn't download")}>
            Bank list
          </Button>
        </div>
      </div>

      <div className={s.stats}>
        <StatCard label="People" value={run.payslips.length} />
        <StatCard label="Gross" value={inr(run.totals.gross)} />
        <StatCard label="Deductions & held" value={inr(run.totals.deductions)} />
        <StatCard label="Net to pay" value={inr(run.totals.net)} />
        <StatCard label="Paid so far" value={inr(run.totals.paid)} />
      </div>

      {draft && (
        <div className={`${s.banner} ${s.bannerInfo}`}>
          This is a draft: change attendance, salaries or rules and press <strong>Recalculate</strong>. When it's right, <strong>Finalize</strong> — that locks {monthName(run.month)}'s staff attendance and records any held salary. Salaries are due between the {run.payWindow.from}th and {run.payWindow.to}th.
        </div>
      )}
      {run.warnings.noSalary.length > 0 && (
        <div className={s.banner}>
          <strong>No salary set — left out:</strong> {run.warnings.noSalary.map((x) => x.name).join(", ")}. Set their salary on the Salaries tab and recalculate.
        </div>
      )}
      {run.warnings.unmarkedDays.length > 0 && (
        <div className={s.banner}>
          <strong>Days not marked in the register:</strong> {run.warnings.unmarkedDays.map((x) => `${x.name} (${x.days})`).join(", ")}.
        </div>
      )}
      {run.warnings.noBank.length > 0 && <div className={s.banner}>No bank account on file (pay in cash or add it on the Staff page): {run.warnings.noBank.join(", ")}.</div>}

      <Card>
        {run.payslips.length > 0 && (
          <div style={{ marginBottom: "0.9rem" }}>
            <FilterBar
              search={q}
              onSearch={setQ}
              shown={shown.length}
              total={run.payslips.length}
              filters={[
                { key: "cat", label: "Role", value: cat, onChange: setCat, options: categoryOptions(run.payslips) },
                {
                  key: "pay",
                  label: "Show",
                  value: pf,
                  onChange: setPf,
                  width: 210,
                  options: [
                    { label: "Everyone", value: "" },
                    { label: "Not paid yet", value: "UNPAID" },
                    { label: "Paid", value: "PAID" },
                    { label: "Withheld", value: "WITHHELD" },
                    { label: "Pay cut (unpaid days)", value: "LOP" },
                    { label: "With adjustments", value: "ADJUSTED" },
                    { label: "With salary held", value: "HELD" },
                  ],
                },
              ]}
            />
          </div>
        )}
        <Table columns={columns} data={shown} keyField="id" emptyMessage={run.payslips.length ? "No one matches the filters." : "No payslips — set salaries first."} />
      </Card>

      {open && <PayslipModal slip={run.payslips.find((p) => p.id === open.id) ?? open} run={run} onClose={() => setOpen(null)} />}
      {paying && <PayModal run={run} onClose={() => setPaying(false)} />}
      {confirm === "finalize" && (
        <ConfirmDialog
          title={`Finalize payroll for ${run.label}?`}
          message={`This recalculates once more from the latest attendance, then locks ${monthName(run.month)}'s staff attendance and records held salary. Staff can then see their slips. You can reopen it later if no payment has been recorded.`}
          confirmLabel="Finalize"
          tone="primary"
          isLoading={finalizing}
          onCancel={() => setConfirm(null)}
          onConfirm={() => act(() => finalize(run.id).unwrap(), "Payroll finalized", "Couldn't finalize").then(() => setConfirm(null))}
        />
      )}
      {confirm === "delete" && (
        <ConfirmDialog
          title={`Delete the draft for ${run.label}?`}
          message="The draft and its adjustments are removed. Attendance and salaries stay as they are."
          confirmLabel="Delete draft"
          tone="danger"
          isLoading={deleting}
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            act(() => remove(run.id).unwrap(), "Draft deleted", "Couldn't delete").then(() => {
              setConfirm(null);
              onBack();
            })
          }
        />
      )}
      {reopenReason !== null && (
        <Modal title={`Reopen payroll for ${run.label}?`} size="sm" onClose={() => setReopenReason(null)}>
          <p className={s.help}>It goes back to draft and the month's attendance unlocks. Not possible once a payment is recorded (undo those first).</p>
          <Input label="Reason" value={reopenReason} maxLength={200} onChange={(e) => setReopenReason(e.target.value)} />
          <div className={s.actions}>
            <Button variant="ghost" onClick={() => setReopenReason(null)}>
              Cancel
            </Button>
            <Button
              isLoading={reopening}
              onClick={() => {
                if (!reopenReason.trim()) return toast.error("Give a reason");
                act(() => reopen({ id: run.id, reason: reopenReason.trim() }).unwrap(), "Payroll reopened", "Couldn't reopen").then(() => setReopenReason(null));
              }}
            >
              Reopen
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Months list
// ---------------------------------------------------------------------------

const PayrollRuns = () => {
  const { data, isLoading } = useGetPayrollRunsQuery();
  const [create, { isLoading: creating }] = useCreatePayrollRunMutation();
  const [openId, setOpenId] = useState<number | null>(null);
  const [month, setMonth] = useState<string>("");

  if (openId) return <RunDetail id={openId} onBack={() => setOpenId(null)} />;
  if (isLoading || !data) return <Spinner />;
  const chosen = month || data.nextMonth;

  const columns: TableColumn<RunListItem>[] = [
    { key: "label", label: "Month", render: (r) => <strong>{r.label}</strong> },
    { key: "status", label: "Status", render: (r) => <Badge tone={r.status === "DRAFT" ? "warning" : "success"}>{r.status === "DRAFT" ? "Draft" : "Final"}</Badge> },
    { key: "people", label: "People" },
    { key: "gross", label: "Gross", render: (r) => <span className={s.money}>{inr(r.gross)}</span> },
    { key: "net", label: "Net", render: (r) => <span className={s.money}>{inr(r.net)}</span> },
    { key: "paid", label: "Paid", render: (r) => `${r.paid} of ${r.people}${r.toPay ? ` · ${r.toPay} to pay` : ""}` },
    {
      key: "open",
      label: "",
      render: (r) => (
        <Button size="sm" variant="outline" onClick={() => setOpenId(r.id)}>
          Open
        </Button>
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <Card title="Make payroll for a month" subtitle="Calculated from the staff register, approved leave, salaries and your rules. You can check and adjust before finalizing.">
        <div className={s.row}>
          <div style={{ width: 190 }}><Input label="Month" type="month" value={chosen} max={todayLocal().slice(0, 7)} onChange={(e) => setMonth(e.target.value)} /></div>
          <Button
            isLoading={creating}
            onClick={async () => {
              try {
                const r = await create(chosen).unwrap();
                toast.success(`Payroll for ${r.label} calculated`);
                setOpenId(r.id);
              } catch (e) {
                toast.error(errorText(e, "Couldn't make the payroll"));
              }
            }}
          >
            Calculate {monthName(chosen)}
          </Button>
        </div>
      </Card>
      <Card title="Months">
        <Table columns={columns} data={data.runs} keyField="id" emptyMessage="No payroll yet. Set salaries first, then calculate a month." />
      </Card>
    </div>
  );
};

export default PayrollRuns;
