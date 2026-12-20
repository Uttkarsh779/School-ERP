import { useMemo, useState } from "react";
import { toast } from "react-toastify";
import { Badge, Button, Card, ConfirmDialog, Input, Modal, Spinner, Table } from "../../../../components/ui";
import type { TableColumn } from "../../../../components/ui";
import {
  CATEGORY_LABEL,
  errorText,
  inr,
  monthName,
  shortDate,
  todayLocal,
  useDeleteSalaryEntryMutation,
  useGetHeldAmountsQuery,
  useGetSalariesQuery,
  useSetSalaryMutation,
  type HeldAmount,
  type SalaryComponent,
  type SalaryRow,
} from "../../../../store/api/staffPayroll.api";
import FilterBar from "../../../../components/shared/Filters/FilterBar";
import { categoryOptions, matchText } from "../../../../components/shared/Filters/filterUtils";
import s from "./Payroll.module.css";

// Each person's monthly salary, one amount per fixed component (Basic, Allowance …). A new
// amount starts from a date; earlier months keep the old one (history below).

const SalaryModal = ({ row, components, onClose }: { row: SalaryRow; components: SalaryComponent[]; onClose: () => void }) => {
  const firstOfMonth = `${todayLocal().slice(0, 7)}-01`;
  const [effectiveFrom, setEffectiveFrom] = useState(row.current ? firstOfMonth : row.joiningDate ?? firstOfMonth);
  const [amounts, setAmounts] = useState<Record<string, string>>(
    Object.fromEntries(components.map((c) => [String(c.id), row.current?.amounts?.[String(c.id)] !== undefined ? String(row.current.amounts[String(c.id)]) : ""]))
  );
  const [note, setNote] = useState("");
  const [save, { isLoading }] = useSetSalaryMutation();
  const [del, { isLoading: removing }] = useDeleteSalaryEntryMutation();
  const [removeId, setRemoveId] = useState<{ id: number; from: string } | null>(null);
  const total = components.filter((c) => c.kind === "EARNING").reduce((t, c) => t + (Number(amounts[String(c.id)]) || 0), 0);

  return (
    <Modal title={`Salary · ${row.name}`} size="md" onClose={onClose}>
      <div style={{ display: "grid", gap: "1rem" }}>
        <div className={s.formGrid}>
          <Input label="Effective from" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          {components.map((c) => (
            <Input
              key={c.id}
              label={`${c.name}${c.kind === "DEDUCTION" ? " (deduction)" : ""} — ₹ per month`}
              type="number"
              min={0}
              step="0.01"
              value={amounts[String(c.id)] ?? ""}
              onChange={(e) => setAmounts({ ...amounts, [String(c.id)]: e.target.value })}
            />
          ))}
          <Input label="Note (optional)" placeholder="e.g. Increment 2026-27" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className={s.netBox}>
          <span>Monthly earnings</span>
          <strong>{inr(total)}</strong>
        </div>
        <p className={s.help}>
          Payroll for a month uses the latest amount that starts on or before the month's last day. Percentage items (PF, ESI …) are worked out automatically from the rules.
        </p>
        <div className={s.actions}>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            isLoading={isLoading}
            onClick={async () => {
              if (!effectiveFrom) return toast.error("Choose the date it starts from");
              try {
                await save({ staffId: row.id, effectiveFrom, amounts, note: note.trim() || undefined }).unwrap();
                toast.success("Salary saved");
                onClose();
              } catch (e) {
                toast.error(errorText(e, "Couldn't save the salary"));
              }
            }}
          >
            Save salary
          </Button>
        </div>

        {row.history.length > 0 && (
          <Card title="History">
            <table className={s.lines}>
              <thead>
                <tr>
                  <th>From</th>
                  <th>Note</th>
                  <th>Monthly</th>
                </tr>
              </thead>
              <tbody>
                {row.history.map((h) => (
                  <tr key={h.id}>
                    <td>{shortDate(h.effectiveFrom)}</td>
                    <td>
                      {h.note ?? ""}{" "}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setRemoveId({ id: h.id, from: h.effectiveFrom })}
                      >
                        Remove
                      </Button>
                    </td>
                    <td>{inr(components.filter((c) => c.kind === "EARNING").reduce((t, c) => t + (Number(h.amounts[String(c.id)]) || 0), 0))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
        {removeId && (
          <ConfirmDialog
            title={`Remove the salary starting ${shortDate(removeId.from)}?`}
            message="Payslips already finalized keep their numbers. Drafts change when recalculated."
            confirmLabel="Remove"
            tone="danger"
            isLoading={removing}
            onCancel={() => setRemoveId(null)}
            onConfirm={async () => {
              try {
                await del(removeId.id).unwrap();
                toast.success("Removed");
                onClose();
              } catch (e) {
                toast.error(errorText(e, "Couldn't remove"));
              }
              setRemoveId(null);
            }}
          />
        )}
      </div>
    </Modal>
  );
};

export const PayrollSalaries = () => {
  const { data, isLoading } = useGetSalariesQuery();
  const [editing, setEditing] = useState<SalaryRow | null>(null);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [flag, setFlag] = useState("");
  const rows = useMemo(
    () =>
      (data?.staff ?? []).filter(
        (r) =>
          matchText(q, r.name, r.employeeCode) &&
          (!cat || r.category === cat) &&
          (!flag || (flag === "SET" && !!r.current) || (flag === "NOT_SET" && !r.current) || (flag === "NO_BANK" && !r.hasBank))
      ),
    [data, q, cat, flag]
  );
  if (isLoading || !data) return <Spinner />;
  const missing = data.staff.filter((r) => !r.current).length;

  const columns: TableColumn<SalaryRow>[] = [
    {
      key: "name",
      label: "Name",
      render: (r) => (
        <div>
          <strong>{r.name}</strong>
          <div className={s.muted}>{[r.employeeCode, CATEGORY_LABEL[r.category] ?? r.category].filter(Boolean).join(" · ")}</div>
        </div>
      ),
    },
    { key: "monthly", label: "Monthly earnings", render: (r) => (r.current ? <span className={s.money}>{inr(r.monthly)}</span> : <Badge tone="warning">Not set</Badge>) },
    { key: "from", label: "Since", render: (r) => (r.current ? shortDate(r.current.effectiveFrom) : "—") },
    { key: "bank", label: "Bank", render: (r) => (r.hasBank ? "On file" : <span className={s.muted}>Not on file</span>) },
    {
      key: "edit",
      label: "",
      render: (r) => (
        <Button size="sm" variant="outline" onClick={() => setEditing(r)}>
          {r.current ? "Change" : "Set salary"}
        </Button>
      ),
    },
  ];

  return (
    <>
      <Card
        title="Salaries"
        subtitle={missing ? `${missing} staff without a salary — they're left out of payroll until one is set.` : "Everyone on the staff has a salary."}
      >
        <div style={{ marginBottom: "0.9rem" }}>
          <FilterBar
            search={q}
            onSearch={setQ}
            shown={rows.length}
            total={data.staff.length}
            filters={[
              { key: "cat", label: "Role", value: cat, onChange: setCat, options: categoryOptions(data.staff) },
              {
                key: "flag",
                label: "Show",
                value: flag,
                onChange: setFlag,
                options: [
                  { label: "Everyone", value: "" },
                  { label: "Salary not set", value: "NOT_SET" },
                  { label: "Salary set", value: "SET" },
                  { label: "No bank account", value: "NO_BANK" },
                ],
              },
            ]}
          />
        </div>
        <Table columns={columns} data={rows} keyField="id" emptyMessage="No one matches the filters." />
      </Card>
      {editing && <SalaryModal row={editing} components={data.components} onClose={() => setEditing(null)} />}
    </>
  );
};

export const PayrollHeld = () => {
  const { data = [], isLoading } = useGetHeldAmountsQuery();
  const [q, setQ] = useState("");
  const [st, setSt] = useState("");
  if (isLoading) return <Spinner />;
  const shown = data.filter((h) => matchText(q, h.name, h.label) && (!st || (st === "WAITING" ? !h.releasedIn : !!h.releasedIn)));
  const columns: TableColumn<HeldAmount>[] = [
    { key: "name", label: "Name", render: (h) => <strong>{h.name}</strong> },
    { key: "label", label: "Held for" },
    { key: "amount", label: "Amount", render: (h) => <span className={s.money}>{inr(h.amount)}</span> },
    { key: "from", label: "Held in", render: (h) => monthName(h.fromMonth) },
    { key: "release", label: "To be paid in", render: (h) => monthName(h.releaseMonth) },
    { key: "status", label: "", render: (h) => (h.releasedIn ? <Badge tone="success">Paid in {monthName(h.releasedIn)}</Badge> : <Badge tone="warning">Waiting</Badge>) },
  ];
  const waiting = data.filter((h) => !h.releasedIn).reduce((t, h) => t + h.amount, 0);
  return (
    <Card title="Held salary" subtitle={`Amounts held by a hold rule (e.g. summer vacation) and paid later. Waiting: ${inr(waiting)}. Added to the payslip of the release month automatically.`}>
      {data.length > 0 && (
        <div style={{ marginBottom: "0.9rem" }}>
          <FilterBar
            search={q}
            onSearch={setQ}
            placeholder="Search name or reason"
            shown={shown.length}
            total={data.length}
            filters={[
              {
                key: "st",
                label: "Status",
                value: st,
                onChange: setSt,
                options: [
                  { label: "All", value: "" },
                  { label: "Waiting", value: "WAITING" },
                  { label: "Paid out", value: "PAID" },
                ],
              },
            ]}
          />
        </div>
      )}
      <Table columns={columns} data={shown} keyField="id" emptyMessage={data.length ? "No one matches the filters." : "Nothing held yet. Add a hold rule in Settings."} />
    </Card>
  );
};
