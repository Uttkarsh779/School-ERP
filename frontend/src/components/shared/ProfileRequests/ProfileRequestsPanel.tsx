import { useState } from "react";
import { toast } from "react-toastify";
import { Badge, Button, EmptyState, Input, Modal, Spinner } from "../../ui";
import { useGetProfileRequestsQuery, useReviewProfileRequestMutation, type FieldChange, type ProfileRequest } from "../../../store/api/studentEdit.api";

const errMsg = (e: unknown, fallback: string) => (e as { data?: { message?: string } })?.data?.message ?? fallback;
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

// Old → new for one field; photos show as pictures.
export const ChangeValue = ({ c, which }: { c: FieldChange; which: "old" | "new" }) => {
  const v = c[which];
  if (v === null || v === undefined || v === "") return <span style={{ color: "var(--erp-text-muted)", fontStyle: "italic" }}>not on record</span>;
  if (c.field === "photoUrl" && typeof v === "string" && /^https:\/\//.test(v)) return <img src={v} alt="" style={{ width: 54, height: 66, objectFit: "cover", borderRadius: 6, border: "1px solid var(--erp-border)" }} />;
  return <span>{String(v)}</span>;
};

export const ChangesTable = ({ changes }: { changes: FieldChange[] }) => (
  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
    <thead>
      <tr style={{ textAlign: "left", color: "var(--erp-text-muted)" }}>
        <th style={{ padding: "4px 6px", fontWeight: 600 }}>Detail</th>
        <th style={{ padding: "4px 6px", fontWeight: 600 }}>Now</th>
        <th style={{ padding: "4px 6px", fontWeight: 600 }}>Change to</th>
      </tr>
    </thead>
    <tbody>
      {changes.map((c) => (
        <tr key={c.field} style={{ borderTop: "1px solid var(--erp-border)" }}>
          <td style={{ padding: "6px", fontWeight: 600, whiteSpace: "nowrap" }}>{c.label}</td>
          <td style={{ padding: "6px" }}><ChangeValue c={c} which="old" /></td>
          <td style={{ padding: "6px", fontWeight: 600 }}><ChangeValue c={c} which="new" /></td>
        </tr>
      ))}
    </tbody>
  </table>
);

// Students' requests to change their contact / family details, waiting for review.
// The office sees every class; a class teacher sees their own class (server decides).
const ProfileRequestsPanel = ({ classSectionId }: { classSectionId?: number }) => {
  const { data: requests = [], isLoading, isError, refetch } = useGetProfileRequestsQuery(classSectionId ? { classSectionId } : undefined);
  const [review, { isLoading: saving }] = useReviewProfileRequestMutation();
  const [rejecting, setRejecting] = useState<ProfileRequest | null>(null);
  const [note, setNote] = useState("");

  const decide = async (r: ProfileRequest, approve: boolean, why?: string) => {
    try {
      await review({ id: r.id, approve, note: why }).unwrap();
      toast.success(approve ? `${r.student?.name}'s details updated` : "Request rejected; the student will see your reason");
      setRejecting(null);
      setNote("");
    } catch (e) {
      toast.error(errMsg(e, "Couldn't save the decision"));
    }
  };

  if (isLoading) return <Spinner />;
  if (isError) return <EmptyState title="Couldn't load the requests" action={<Button variant="outline" onClick={() => refetch()}>Retry</Button>} />;
  if (!requests.length) return <EmptyState title="No requests waiting" description="When a student asks to change their contact or family details, it shows here for approval." />;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
      {requests.map((r) => (
        <div key={r.id} style={{ border: "1px solid var(--erp-border)", borderRadius: 10, padding: "0.8rem 0.9rem", background: "var(--erp-surface)" }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: "0.4rem 1rem", marginBottom: "0.5rem" }}>
            <div>
              <strong>{r.student?.name}</strong>{" "}
              <span style={{ color: "var(--erp-text-muted)", fontSize: "0.86rem" }}>
                {r.student?.classSection} · Roll {r.student?.rollNo || "—"} · {r.student?.admissionNo}
              </span>
            </div>
            <Badge tone="warning">Asked {when(r.createdAt)}</Badge>
          </div>
          <ChangesTable changes={r.changes} />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem", marginTop: "0.7rem" }}>
            <Button size="sm" variant="outline" disabled={saving} onClick={() => { setRejecting(r); setNote(""); }}>Reject</Button>
            <Button size="sm" disabled={saving} onClick={() => decide(r, true)}>Approve &amp; update record</Button>
          </div>
        </div>
      ))}

      {rejecting && (
        <Modal title={`Reject ${rejecting.student?.name}'s request`} onClose={() => setRejecting(null)}>
          <Input label="Reason (the student sees this)" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Mobile number is incomplete; please check it" />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem", marginTop: "1rem" }}>
            <Button variant="ghost" onClick={() => setRejecting(null)}>Cancel</Button>
            <Button variant="danger" isLoading={saving} disabled={note.trim().length < 3} onClick={() => decide(rejecting, false, note.trim())}>Reject</Button>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default ProfileRequestsPanel;
