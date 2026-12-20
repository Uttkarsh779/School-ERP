import { useState } from "react";
import { toast } from "react-toastify";
import { Badge, Button, Card, Input, Modal, Select, Table } from "../../ui";
import type { TableColumn } from "../../ui";
import {
  useApplyLeaveMutation,
  useCancelLeaveMutation,
  useDecideLeaveMutation,
  type LeaveRequest,
  type LeaveStatus,
} from "../../../store/api/leaves.api";
import { useGetMyLeaveBalancesQuery, useGetStaffBalancesQuery, useGetStaffLeaveTypesQuery } from "../../../store/api/staffPayroll.api";

// Shared leave UI: apply form, requests table (own / to decide), decision dialog.

const errorOf = (err: unknown, fallback: string) => (err as { data?: { message?: string } })?.data?.message ?? fallback;
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const STATUS_META: Record<LeaveStatus, { label: string; tone: "warning" | "success" | "danger" | "neutral" }> = {
  PENDING: { label: "Pending", tone: "warning" },
  APPROVED: { label: "Approved", tone: "success" },
  REJECTED: { label: "Rejected", tone: "danger" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// `staff`: staff apply with a leave type (CL, LWP …) and see how much is left this year.
export const ApplyLeaveCard = ({ who, hint, staff = false }: { who: string; hint?: string; staff?: boolean }) => {
  const [form, setForm] = useState({ fromDate: todayLocal(), toDate: todayLocal(), reason: "", leaveTypeId: "" });
  const [apply, { isLoading }] = useApplyLeaveMutation();
  const { data: types = [] } = useGetStaffLeaveTypesQuery(undefined, { skip: !staff });
  const { data: balances = [] } = useGetMyLeaveBalancesQuery(undefined, { skip: !staff });
  const chosen = types.find((t) => String(t.id) === form.leaveTypeId);
  const left = balances.find((b) => b.id === chosen?.id);

  const days =
    form.fromDate && form.toDate && form.toDate >= form.fromDate
      ? Math.round((new Date(form.toDate).getTime() - new Date(form.fromDate).getTime()) / 86_400_000) + 1
      : 0;

  const submit = async () => {
    if (!days) return toast.error("Check the dates — the end date can't be before the start date");
    if (form.reason.trim().length < 5) return toast.error("Please give a reason (at least 5 characters)");
    if (staff && types.length && !form.leaveTypeId) return toast.error("Choose the type of leave");
    try {
      await apply({ fromDate: form.fromDate, toDate: form.toDate, reason: form.reason.trim(), leaveTypeId: form.leaveTypeId ? Number(form.leaveTypeId) : undefined }).unwrap();
      toast.success("Leave request sent");
      setForm({ fromDate: todayLocal(), toDate: todayLocal(), reason: "", leaveTypeId: "" });
    } catch (e) {
      toast.error(errorOf(e, "Couldn't send the request"));
    }
  };

  return (
    <Card title={`Apply for leave · ${who}`} subtitle={hint}>
      <div className="erp-two-up-sm" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: "1rem", alignItems: "end" }}>
        <Input label="From" type="date" value={form.fromDate} onChange={(e) => setForm({ ...form, fromDate: e.target.value })} />
        <Input label="To" type="date" value={form.toDate} min={form.fromDate} onChange={(e) => setForm({ ...form, toDate: e.target.value })} />
        {staff && types.length > 0 && (
          <Select
            label="Type of leave"
            value={form.leaveTypeId}
            onChange={(e) => setForm({ ...form, leaveTypeId: e.target.value })}
            options={[{ label: "Choose…", value: "" }, ...types.map((t) => ({ label: `${t.code} · ${t.name}`, value: String(t.id) }))]}
          />
        )}
        <div style={{ gridColumn: "1 / -1" }}>
          <Input label="Reason" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. Fever — doctor advised rest" />
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "1rem", gap: "1rem", flexWrap: "wrap" }}>
        <span style={{ fontSize: "0.84rem", color: "var(--erp-text-muted)" }}>
          {days ? `${days} day${days === 1 ? "" : "s"}` : ""}
          {staff && balances.length > 0 && ` · Left this year: ${balances.map((b) => `${b.code} ${b.left} of ${b.quota}`).join(", ")}`}
          {chosen?.maxAtOnce ? ` · ${chosen.code}: at most ${chosen.maxAtOnce} working day${chosen.maxAtOnce === 1 ? "" : "s"} at a time` : ""}
          {left && days > left.left ? ` · more than your ${left.code} left — the extra days are unpaid` : ""}
        </span>
        <Button onClick={submit} isLoading={isLoading}>
          Send request
        </Button>
      </div>
    </Card>
  );
};

interface LeaveTableProps {
  rows: LeaveRequest[];
  mode: "mine" | "decide";
  showPerson?: boolean;
  emptyMessage?: string;
}

export const LeaveTable = ({ rows, mode, showPerson, emptyMessage = "No leave requests." }: LeaveTableProps) => {
  const [cancel, { isLoading: cancelling }] = useCancelLeaveMutation();
  const [deciding, setDeciding] = useState<{ leave: LeaveRequest; approve: boolean } | null>(null);
  const [cancelling2, setCancelling2] = useState<{ leave: LeaveRequest; own: boolean } | null>(null);
  const today = todayLocal();
  const approvedStaff = (l: LeaveRequest) => l.status === "APPROVED" && l.kind === "STAFF";

  const columns: TableColumn<LeaveRequest>[] = [
    ...(showPerson
      ? [
          {
            key: "person",
            label: "Who",
            render: (l: LeaveRequest) =>
              l.student ? (
                <div>
                  <strong>{l.student.name}</strong>
                  <div style={{ fontSize: "0.78rem", color: "var(--erp-text-muted)" }}>
                    {l.student.classSection} · Roll {l.student.rollNo}
                  </div>
                </div>
              ) : (
                <div>
                  <strong>{l.staff?.name}</strong>
                  <div style={{ fontSize: "0.78rem", color: "var(--erp-text-muted)" }}>Staff</div>
                </div>
              ),
          },
        ]
      : []),
    {
      key: "dates",
      label: "Dates",
      render: (l) => (
        <div>
          {fmtDay(l.fromDate)}
          {l.toDate !== l.fromDate && ` – ${fmtDay(l.toDate)}`}
          <div style={{ fontSize: "0.78rem", color: "var(--erp-text-muted)" }}>
            {l.days} day{l.days === 1 ? "" : "s"}
          </div>
        </div>
      ),
    },
    {
      key: "reason",
      label: "Reason",
      render: (l) => (
        <div>
          {l.leaveType && <Badge tone="info">{l.leaveType.code}</Badge>} {l.reason}
        </div>
      ),
    },
    {
      key: "status",
      label: "Status",
      render: (l) => (
        <div>
          <Badge tone={STATUS_META[l.status].tone}>{STATUS_META[l.status].label}</Badge>
          {l.decidedBy && (
            <div style={{ fontSize: "0.76rem", color: "var(--erp-text-muted)" }}>
              by {l.decidedBy}
              {l.decisionNote ? ` — “${l.decisionNote}”` : ""}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "actions",
      label: "",
      render: (l) =>
        approvedStaff(l) ? (
          mode === "mine" ? (
            l.fromDate.slice(0, 10) > today ? (
              <Button size="sm" variant="ghost" onClick={() => setCancelling2({ leave: l, own: true })}>
                Withdraw
              </Button>
            ) : null
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setCancelling2({ leave: l, own: false })}>
              Cancel leave
            </Button>
          )
        ) : l.status !== "PENDING" ? null : mode === "mine" ? (
          <Button size="sm" variant="ghost" isLoading={cancelling} onClick={async () => {
            try {
              await cancel({ id: l.id }).unwrap();
              toast.success("Request cancelled");
            } catch (e) {
              toast.error(errorOf(e, "Couldn't cancel"));
            }
          }}>
            Cancel
          </Button>
        ) : (
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
            <Button size="sm" onClick={() => setDeciding({ leave: l, approve: true })}>Approve</Button>
            <Button size="sm" variant="ghost" onClick={() => setDeciding({ leave: l, approve: false })}>Reject</Button>
          </div>
        ),
    },
  ];

  return (
    <>
      <Table columns={columns} data={rows} keyField="id" emptyMessage={emptyMessage} />
      {deciding && <DecisionModal leave={deciding.leave} approve={deciding.approve} onClose={() => setDeciding(null)} />}
      {cancelling2 && <CancelApprovedModal leave={cancelling2.leave} own={cancelling2.own} onClose={() => setCancelling2(null)} />}
    </>
  );
};

// Cancel an approved staff leave: the person themselves before it starts, or the office (reason
// required). Its Leave marks come off the staff register.
const CancelApprovedModal = ({ leave, own, onClose }: { leave: LeaveRequest; own: boolean; onClose: () => void }) => {
  const [reason, setReason] = useState("");
  const [cancel, { isLoading }] = useCancelLeaveMutation();
  const who = own ? "your" : `${leave.staff?.name ?? "this person"}'s`;
  const submit = async () => {
    if (!own && reason.trim().length < 3) return toast.error("Give a reason for cancelling");
    try {
      const r = await cancel({ id: leave.id, reason: reason.trim() || undefined }).unwrap();
      toast.success(`Leave cancelled${r.attendanceCleared ? ` · ${r.attendanceCleared} day(s) taken off the staff register` : ""}`);
      onClose();
    } catch (e) {
      toast.error(errorOf(e, "Couldn't cancel the leave"));
    }
  };
  return (
    <Modal title={own ? "Withdraw your leave?" : "Cancel this approved leave?"} onClose={onClose}>
      <p style={{ margin: "0 0 0.75rem", fontSize: "0.9rem" }}>
        Cancel {who} {leave.leaveType?.code ?? ""} leave · {fmtDay(leave.fromDate)}
        {leave.toDate !== leave.fromDate && ` – ${fmtDay(leave.toDate)}`} ({leave.days} day{leave.days === 1 ? "" : "s"}).
      </p>
      <p style={{ margin: "0 0 1rem", fontSize: "0.84rem", color: "var(--erp-text-muted)" }}>
        {own
          ? "The days are taken off the staff register and the leave goes back to your balance."
          : "The Leave marks come off the staff register — those days show as not marked, so mark them (present, absent …) in Staff Attendance. The leave goes back to their balance. They are told."}
      </p>
      <Input label={own ? "Reason (optional)" : "Reason"} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder={own ? "" : "e.g. Came to school after all"} />
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: "0.6rem", marginTop: "1rem" }}>
        <Button variant="outline" onClick={onClose}>Keep the leave</Button>
        <Button variant="danger" onClick={submit} isLoading={isLoading}>
          {own ? "Withdraw" : "Cancel leave"}
        </Button>
      </div>
    </Modal>
  );
};

const DecisionModal = ({ leave, approve, onClose }: { leave: LeaveRequest; approve: boolean; onClose: () => void }) => {
  const [note, setNote] = useState("");
  const [decide, { isLoading }] = useDecideLeaveMutation();
  const isStaff = leave.kind === "STAFF" && !!leave.staff;
  const { data: types = [] } = useGetStaffLeaveTypesQuery(undefined, { skip: !isStaff || !approve });
  const { data: balances = [] } = useGetStaffBalancesQuery(leave.staff?.id ?? 0, { skip: !isStaff || !approve });
  const [typeId, setTypeId] = useState(leave.leaveType ? String(leave.leaveType.id) : "");
  const who = leave.student?.name ?? leave.staff?.name ?? "this person";

  const submit = async () => {
    try {
      const res = await decide({ id: leave.id, approved: approve, note: note.trim() || undefined, leaveTypeId: isStaff && approve && typeId ? Number(typeId) : undefined }).unwrap();
      toast.success(
        approve
          ? `Leave approved${res.attendanceMarked ? ` · ${res.attendanceMarked} day(s) marked Leave in ${isStaff ? "staff " : ""}attendance` : ""}`
          : "Leave rejected"
      );
      onClose();
    } catch (e) {
      toast.error(errorOf(e, "Couldn't save the decision"));
    }
  };

  return (
    <Modal title={approve ? "Approve leave?" : "Reject leave?"} onClose={onClose}>
      <p style={{ margin: "0 0 1rem", fontSize: "0.9rem" }}>
        {who} · {fmtDay(leave.fromDate)}
        {leave.toDate !== leave.fromDate && ` – ${fmtDay(leave.toDate)}`} ({leave.days} day{leave.days === 1 ? "" : "s"})
        <br />
        <span style={{ color: "var(--erp-text-muted)" }}>“{leave.reason}”</span>
      </p>
      {approve && leave.kind === "STUDENT" && (
        <p style={{ margin: "0 0 1rem", fontSize: "0.84rem", color: "var(--erp-text-muted)" }}>
          These days (except Sundays) will be marked <strong>Leave</strong> in attendance, unless the student was marked present.
        </p>
      )}
      {approve && isStaff && (
        <div style={{ margin: "0 0 1rem", display: "grid", gap: "0.5rem" }}>
          {types.length > 0 && (
            <Select
              label="Type of leave"
              value={typeId}
              onChange={(e) => setTypeId(e.target.value)}
              options={[...(leave.leaveType ? [] : [{ label: "Choose…", value: "" }]), ...types.map((t) => ({ label: `${t.code} · ${t.name}${t.id === leave.leaveType?.id ? " (as requested)" : ""}`, value: String(t.id) }))]}
            />
          )}
          <span style={{ fontSize: "0.84rem", color: "var(--erp-text-muted)" }}>
            Working days are marked Leave in staff attendance.{" "}
            {balances.length > 0 && `Left this year: ${balances.map((b) => `${b.code} ${b.left} of ${b.quota}`).join(", ")} — days beyond that are unpaid.`}
          </span>
        </div>
      )}
      <Input label={approve ? "Note (optional)" : "Reason for rejecting (optional)"} value={note} onChange={(e) => setNote(e.target.value)} />
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: "0.6rem", marginTop: "1rem" }}>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button variant={approve ? "primary" : "danger"} onClick={submit} isLoading={isLoading}>
          {approve ? "Approve" : "Reject"}
        </Button>
      </div>
    </Modal>
  );
};
