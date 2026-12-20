import { useEffect, useState } from "react";
import { toast } from "react-toastify";
import { Badge, Button, Card, ConfirmDialog, Input, Modal, Select, Spinner, Table } from "../../../../components/ui";
import type { TableColumn } from "../../../../components/ui";
import {
  CATEGORY_LABEL,
  errorText,
  inr,
  monthName,
  shortDate,
  useDeleteHoldRuleMutation,
  useGetPayrollSettingsQuery,
  useSaveComponentMutation,
  useSaveHoldRuleMutation,
  useSaveLeaveTypeMutation,
  useUpdatePayrollRulesMutation,
  type HoldRule,
  type LeaveType,
  type PayrollRules,
  type SalaryComponent,
} from "../../../../store/api/staffPayroll.api";
import s from "./Payroll.module.css";

// The Super Admin's payroll rules. The defaults follow the teacher contract and can all be
// changed: working days, late marks, per-day pay, leave types, salary parts, held salary.

const SATURDAYS = [1, 2, 3, 4, 5];
const ord = (n: number) => ["", "1st", "2nd", "3rd", "4th", "5th"][n];

const RulesCard = ({ rules, leaveTypes }: { rules: PayrollRules; leaveTypes: LeaveType[] }) => {
  const [form, setForm] = useState(rules);
  const [save, { isLoading }] = useUpdatePayrollRulesMutation();
  useEffect(() => setForm(rules), [rules]);
  const set = <K extends keyof PayrollRules>(k: K, v: PayrollRules[K]) => setForm({ ...form, [k]: v });

  return (
    <Card title="Rules" subtitle="Used for every payroll calculation. A finalized month keeps the numbers it was calculated with.">
      <div style={{ display: "grid", gap: "1.1rem" }}>
        <div>
          <strong>Staff days off</strong>
          <div className={s.row} style={{ marginTop: "0.4rem" }}>
            <label className={s.check}>
              <input type="checkbox" checked={form.staffSundayOff} onChange={(e) => set("staffSundayOff", e.target.checked)} /> Sunday
            </label>
            {SATURDAYS.map((n) => (
              <label key={n} className={s.check}>
                <input
                  type="checkbox"
                  checked={form.staffOffSaturdays.includes(n)}
                  onChange={(e) => set("staffOffSaturdays", e.target.checked ? [...form.staffOffSaturdays, n].sort() : form.staffOffSaturdays.filter((x) => x !== n))}
                />
                {ord(n)} Saturday
              </label>
            ))}
          </div>
          <p className={s.help}>Holidays from the School Calendar (for everyone or for staff) are also paid days off.</p>
        </div>

        <div className={s.formGrid}>
          <Input label="Reporting time" type="time" value={form.reportingTime} onChange={(e) => set("reportingTime", e.target.value)} />
          <Input label="Leaving time" type="time" value={form.leavingTime} onChange={(e) => set("leavingTime", e.target.value)} />
          <Input label="Working hours a day" type="number" min={1} max={24} step={0.5} value={form.workHoursPerDay} onChange={(e) => set("workHoursPerDay", Number(e.target.value))} />
        </div>

        <div className={s.formGrid}>
          <Input label="Late marks that make one day" type="number" min={0} max={31} value={form.latesPerDay} onChange={(e) => set("latesPerDay", Number(e.target.value))} />
          <Select
            label="That day is taken from"
            value={form.lateLeaveTypeId ?? ""}
            onChange={(e) => set("lateLeaveTypeId", e.target.value ? Number(e.target.value) : null)}
            options={[{ label: "Nothing — straight unpaid", value: "" }, ...leaveTypes.filter((t) => t.isActive).map((t) => ({ label: `${t.code} · ${t.name}`, value: t.id }))]}
          />
          <Input label="Late fine on special days (₹)" type="number" min={0} value={form.lateFineAmount} onChange={(e) => set("lateFineAmount", Number(e.target.value))} />
        </div>
        <p className={s.help} style={{ marginTop: "-0.6rem" }}>
          Every {form.latesPerDay || "N"} late marks in a month = one day {form.lateLeaveTypeId ? "from that leave while any is left, then unpaid" : "unpaid"} (0 switches this off). The fine applies when the office ticks "special day, no valid reason" on a late mark.
        </p>

        <div className={s.formGrid}>
          <Select
            label="One day's pay is the monthly salary divided by"
            value={form.payDayBasis}
            onChange={(e) => set("payDayBasis", e.target.value as PayrollRules["payDayBasis"])}
            options={[
              { label: "Days in the month (28–31)", value: "MONTH_DAYS" },
              { label: "30 every month", value: "THIRTY" },
              { label: "Working days in the month", value: "WORKING_DAYS" },
            ]}
          />
          <Select
            label="A working day with no mark counts as"
            value={form.unmarkedAs}
            onChange={(e) => set("unmarkedAs", e.target.value as PayrollRules["unmarkedAs"])}
            options={[
              { label: "Present (paid)", value: "PRESENT" },
              { label: "Absent (unpaid)", value: "ABSENT" },
            ]}
          />
          <Input label="Salary paid from day" type="number" min={1} max={31} value={form.payFromDay} onChange={(e) => set("payFromDay", Number(e.target.value))} />
          <Input label="…to day" type="number" min={1} max={31} value={form.payToDay} onChange={(e) => set("payToDay", Number(e.target.value))} />
        </div>

        <div className={s.actions} style={{ marginTop: 0 }}>
          <Button
            isLoading={isLoading}
            onClick={async () => {
              try {
                await save(form).unwrap();
                toast.success("Rules saved");
              } catch (e) {
                toast.error(errorText(e, "Couldn't save the rules"));
              }
            }}
          >
            Save rules
          </Button>
        </div>
      </div>
    </Card>
  );
};

// ---------------------------------------------------------------------------

const LeaveTypeModal = ({ item, onClose }: { item: Partial<LeaveType> | null; onClose: () => void }) => {
  const [f, setF] = useState<Partial<LeaveType>>(item ?? { code: "", name: "", daysPerYear: 12, isPaid: true, maxAtOnce: null, isActive: true });
  const [save, { isLoading }] = useSaveLeaveTypeMutation();
  return (
    <Modal title={item?.id ? `Leave type · ${item.code}` : "New leave type"} size="sm" onClose={onClose}>
      <div style={{ display: "grid", gap: "0.8rem" }}>
        <div className={s.formGrid}>
          <Input label="Code" placeholder="CL" maxLength={10} value={f.code ?? ""} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />
          <Input label="Name" placeholder="Casual leave" maxLength={60} value={f.name ?? ""} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Input label="Days per year (blank = no limit)" type="number" min={0} step={0.5} value={f.daysPerYear ?? ""} onChange={(e) => setF({ ...f, daysPerYear: e.target.value === "" ? null : Number(e.target.value) })} />
          <Input label="Most working days at a time (blank = any)" type="number" min={1} value={f.maxAtOnce ?? ""} onChange={(e) => setF({ ...f, maxAtOnce: e.target.value === "" ? null : Number(e.target.value) })} />
        </div>
        <label className={s.check}>
          <input type="checkbox" checked={!!f.isPaid} onChange={(e) => setF({ ...f, isPaid: e.target.checked })} /> Paid leave (beyond the yearly days it becomes unpaid)
        </label>
        <label className={s.check}>
          <input type="checkbox" checked={f.isActive !== false} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> In use
        </label>
        <p className={s.help}>The leave year follows the academic session.</p>
        <div className={s.actions}>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            isLoading={isLoading}
            onClick={async () => {
              try {
                await save({ id: f.id, code: f.code, name: f.name, daysPerYear: f.daysPerYear ?? null, isPaid: !!f.isPaid, maxAtOnce: f.maxAtOnce ?? null, isActive: f.isActive !== false }).unwrap();
                toast.success("Leave type saved");
                onClose();
              } catch (e) {
                toast.error(errorText(e, "Couldn't save"));
              }
            }}
          >
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
};

const ComponentModal = ({ item, onClose }: { item: Partial<SalaryComponent> | null; onClose: () => void }) => {
  const [f, setF] = useState<Partial<SalaryComponent>>(item ?? { name: "", kind: "EARNING", calc: "FIXED", percent: null, percentOf: null, maxAmount: null, prorate: true, isBasic: false, isActive: true });
  const [save, { isLoading }] = useSaveComponentMutation();
  return (
    <Modal title={item?.id ? `Salary part · ${item.name}` : "New salary part"} size="sm" onClose={onClose}>
      <div style={{ display: "grid", gap: "0.8rem" }}>
        <div className={s.formGrid}>
          <Input label="Name" maxLength={60} placeholder="e.g. Transport allowance" value={f.name ?? ""} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Select
            label="Type"
            value={f.kind}
            onChange={(e) => setF({ ...f, kind: e.target.value as SalaryComponent["kind"] })}
            options={[
              { label: "Earning", value: "EARNING" },
              { label: "Deduction", value: "DEDUCTION" },
            ]}
          />
          <Select
            label="Amount"
            value={f.calc}
            onChange={(e) => setF({ ...f, calc: e.target.value as SalaryComponent["calc"], percentOf: e.target.value === "PERCENT" ? f.percentOf ?? "BASIC" : null })}
            options={[
              { label: "Fixed — set per person", value: "FIXED" },
              { label: "Percentage", value: "PERCENT" },
            ]}
          />
          {f.calc === "PERCENT" && (
            <>
              <Input label="Percent" type="number" min={0} max={100} step="0.01" value={f.percent ?? ""} onChange={(e) => setF({ ...f, percent: e.target.value === "" ? null : Number(e.target.value) })} />
              <Select
                label="Of"
                value={f.percentOf ?? "BASIC"}
                onChange={(e) => setF({ ...f, percentOf: e.target.value as "BASIC" | "GROSS" })}
                options={[
                  { label: "Basic salary earned", value: "BASIC" },
                  { label: "Gross earned", value: "GROSS" },
                ]}
              />
            </>
          )}
          <Input label="Maximum ₹ (blank = none)" type="number" min={0} value={f.maxAmount ?? ""} onChange={(e) => setF({ ...f, maxAmount: e.target.value === "" ? null : Number(e.target.value) })} />
        </div>
        <label className={s.check}>
          <input type="checkbox" checked={!!f.prorate} onChange={(e) => setF({ ...f, prorate: e.target.checked })} /> Reduce for unpaid days
        </label>
        {f.kind === "EARNING" && f.calc === "FIXED" && (
          <label className={s.check}>
            <input type="checkbox" checked={!!f.isBasic} onChange={(e) => setF({ ...f, isBasic: e.target.checked })} /> This is the basic salary (PF is worked out from it)
          </label>
        )}
        <label className={s.check}>
          <input type="checkbox" checked={f.isActive !== false} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> In use
        </label>
        <div className={s.actions}>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            isLoading={isLoading}
            onClick={async () => {
              try {
                await save({
                  id: f.id,
                  name: f.name,
                  kind: f.kind,
                  calc: f.calc,
                  percent: f.calc === "PERCENT" ? f.percent ?? null : null,
                  percentOf: f.calc === "PERCENT" ? f.percentOf ?? "BASIC" : null,
                  maxAmount: f.maxAmount ?? null,
                  prorate: !!f.prorate,
                  isBasic: !!f.isBasic,
                  isActive: f.isActive !== false,
                }).unwrap();
                toast.success("Saved");
                onClose();
              } catch (e) {
                toast.error(errorText(e, "Couldn't save"));
              }
            }}
          >
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
};

const HoldRuleModal = ({ item, onClose }: { item: Partial<HoldRule> | null; onClose: () => void }) => {
  const [f, setF] = useState<Partial<HoldRule>>(item ?? { name: "Summer vacation", fromDate: "", toDate: "", releaseMonth: "", staffCategories: ["TEACHER"], isActive: true });
  const [save, { isLoading }] = useSaveHoldRuleMutation();
  const cats = f.staffCategories ?? [];
  return (
    <Modal title={item?.id ? `Hold rule · ${item.name}` : "New hold rule"} size="md" onClose={onClose}>
      <div style={{ display: "grid", gap: "0.8rem" }}>
        <p className={s.help} style={{ margin: 0 }}>
          The salary for these dates is held on that month's payslip and added to the payslip of the month you choose. For the contract's summer rule, add two: the vacation itself (paid in December) and the days worked before it (paid when school reopens).
        </p>
        <div className={s.formGrid}>
          <Input label="Name" maxLength={80} value={f.name ?? ""} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Input label="From" type="date" value={f.fromDate ?? ""} onChange={(e) => setF({ ...f, fromDate: e.target.value })} />
          <Input label="To" type="date" value={f.toDate ?? ""} onChange={(e) => setF({ ...f, toDate: e.target.value })} />
          <Input label="Pay it in" type="month" value={f.releaseMonth ?? ""} onChange={(e) => setF({ ...f, releaseMonth: e.target.value })} />
        </div>
        <div>
          <strong style={{ fontSize: "0.9rem" }}>Who (none ticked = everyone)</strong>
          <div className={s.row} style={{ marginTop: "0.4rem" }}>
            {Object.entries(CATEGORY_LABEL).map(([k, label]) => (
              <label key={k} className={s.check}>
                <input type="checkbox" checked={cats.includes(k)} onChange={(e) => setF({ ...f, staffCategories: e.target.checked ? [...cats, k] : cats.filter((x) => x !== k) })} />
                {label}
              </label>
            ))}
          </div>
        </div>
        <label className={s.check}>
          <input type="checkbox" checked={f.isActive !== false} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> In use
        </label>
        <div className={s.actions}>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            isLoading={isLoading}
            onClick={async () => {
              try {
                await save({ id: f.id, name: f.name, fromDate: f.fromDate, toDate: f.toDate, releaseMonth: f.releaseMonth, staffCategories: cats, isActive: f.isActive !== false }).unwrap();
                toast.success("Hold rule saved");
                onClose();
              } catch (e) {
                toast.error(errorText(e, "Couldn't save"));
              }
            }}
          >
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
};

const PayrollSettings = () => {
  const { data, isLoading } = useGetPayrollSettingsQuery();
  const [leaveType, setLeaveType] = useState<Partial<LeaveType> | null | undefined>(undefined);
  const [component, setComponent] = useState<Partial<SalaryComponent> | null | undefined>(undefined);
  const [holdRule, setHoldRule] = useState<Partial<HoldRule> | null | undefined>(undefined);
  const [deleteRule, setDeleteRule] = useState<HoldRule | null>(null);
  const [del, { isLoading: deleting }] = useDeleteHoldRuleMutation();
  if (isLoading || !data) return <Spinner />;

  const ltCols: TableColumn<LeaveType>[] = [
    { key: "code", label: "Leave", render: (t) => <strong>{t.code} · {t.name}</strong> },
    { key: "days", label: "Days a year", render: (t) => (t.daysPerYear === null ? "No limit" : t.daysPerYear) },
    { key: "paid", label: "Paid", render: (t) => (t.isPaid ? "Yes" : "No") },
    { key: "max", label: "At a time", render: (t) => t.maxAtOnce ?? "Any" },
    { key: "active", label: "", render: (t) => (t.isActive ? <Badge tone="success">In use</Badge> : <Badge tone="neutral">Off</Badge>) },
    { key: "edit", label: "", render: (t) => <Button size="sm" variant="outline" onClick={() => setLeaveType(t)}>Edit</Button> },
  ];
  const compCols: TableColumn<SalaryComponent>[] = [
    { key: "name", label: "Part", render: (c) => <strong>{c.name}{c.isBasic ? " (basic)" : ""}</strong> },
    { key: "kind", label: "Type", render: (c) => (c.kind === "EARNING" ? "Earning" : "Deduction") },
    {
      key: "calc",
      label: "Amount",
      render: (c) =>
        c.calc === "FIXED" ? "Set per person" : `${c.percent}% of ${c.percentOf === "GROSS" ? "gross" : "basic"}${c.maxAmount !== null ? `, max ${inr(c.maxAmount)}` : ""}`,
    },
    { key: "prorate", label: "Unpaid days", render: (c) => (c.prorate ? "Reduced" : "Full") },
    { key: "active", label: "", render: (c) => (c.isActive ? <Badge tone="success">In use</Badge> : <Badge tone="neutral">Off</Badge>) },
    { key: "edit", label: "", render: (c) => <Button size="sm" variant="outline" onClick={() => setComponent(c)}>Edit</Button> },
  ];
  const holdCols: TableColumn<HoldRule>[] = [
    { key: "name", label: "Rule", render: (h) => <strong>{h.name}</strong> },
    { key: "dates", label: "Dates", render: (h) => `${shortDate(h.fromDate)} – ${shortDate(h.toDate)}` },
    { key: "release", label: "Paid in", render: (h) => monthName(h.releaseMonth) },
    { key: "who", label: "Who", render: (h) => (h.staffCategories.length ? h.staffCategories.map((c) => CATEGORY_LABEL[c] ?? c).join(", ") : "Everyone") },
    { key: "active", label: "", render: (h) => (h.isActive ? <Badge tone="success">In use</Badge> : <Badge tone="neutral">Off</Badge>) },
    {
      key: "edit",
      label: "",
      render: (h) => (
        <div style={{ display: "flex", gap: "0.4rem" }}>
          <Button size="sm" variant="outline" onClick={() => setHoldRule(h)}>Edit</Button>
          <Button size="sm" variant="ghost" onClick={() => setDeleteRule(h)}>Delete</Button>
        </div>
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <RulesCard rules={data.rules} leaveTypes={data.leaveTypes} />
      <Card title="Leave types" subtitle="What staff choose when they apply for leave." action={<Button size="sm" onClick={() => setLeaveType(null)}>+ Leave type</Button>}>
        <Table columns={ltCols} data={data.leaveTypes} keyField="id" showPagination={false} />
      </Card>
      <Card title="Salary parts" subtitle="Earnings and deductions on every payslip. PF and ESI are off until you switch them on." action={<Button size="sm" onClick={() => setComponent(null)}>+ Salary part</Button>}>
        <Table columns={compCols} data={data.components} keyField="id" showPagination={false} />
      </Card>
      <Card title="Held salary rules" subtitle="Hold the salary for some dates and pay it in a later month (e.g. summer vacation paid in December)." action={<Button size="sm" onClick={() => setHoldRule(null)}>+ Hold rule</Button>}>
        <Table columns={holdCols} data={data.holdRules} keyField="id" showPagination={false} emptyMessage="No hold rules." />
      </Card>
      {leaveType !== undefined && <LeaveTypeModal item={leaveType} onClose={() => setLeaveType(undefined)} />}
      {component !== undefined && <ComponentModal item={component} onClose={() => setComponent(undefined)} />}
      {holdRule !== undefined && <HoldRuleModal item={holdRule} onClose={() => setHoldRule(undefined)} />}
      {deleteRule && (
        <ConfirmDialog
          title={`Delete "${deleteRule.name}"?`}
          message="Only possible if no salary has been held under it yet. Otherwise switch it off."
          confirmLabel="Delete"
          tone="danger"
          isLoading={deleting}
          onCancel={() => setDeleteRule(null)}
          onConfirm={async () => {
            try {
              await del(deleteRule.id).unwrap();
              toast.success("Deleted");
            } catch (e) {
              toast.error(errorText(e, "Couldn't delete"));
            }
            setDeleteRule(null);
          }}
        />
      )}
    </div>
  );
};

export default PayrollSettings;
