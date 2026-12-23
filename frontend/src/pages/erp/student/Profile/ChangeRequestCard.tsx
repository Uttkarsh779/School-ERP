import { useState } from "react";
import { toast } from "react-toastify";
import { Badge, Button, FormGrid, ImageUpload, Input, Modal } from "../../../../components/ui";
import {
  useGetMyProfileRequestQuery,
  useSubmitMyProfileRequestMutation,
  useWithdrawMyProfileRequestMutation,
} from "../../../../store/api/studentEdit.api";
import { ChangesTable } from "../../../../components/shared/ProfileRequests/ProfileRequestsPanel";

const errMsg = (e: unknown, fallback: string) => (e as { data?: { message?: string } })?.data?.message ?? fallback;
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

const FIELDS: Array<{ key: string; label: string; tel?: boolean }> = [
  { key: "fatherName", label: "Father's name" },
  { key: "fatherContact", label: "Father's mobile", tel: true },
  { key: "motherName", label: "Mother's name" },
  { key: "motherContact", label: "Mother's mobile", tel: true },
  { key: "contactNumber", label: "My mobile", tel: true },
  { key: "bloodGroup", label: "Blood group" },
  { key: "address", label: "Address" },
];

// When the school allows it, a student asks to change their contact and family details.
// Nothing changes on the record until the class teacher or the office approves.
const ChangeRequestCard = ({ profile }: { profile: IStudent }) => {
  const { data: state } = useGetMyProfileRequestQuery();
  const [submit, { isLoading: sending }] = useSubmitMyProfileRequestMutation();
  const [withdraw, { isLoading: withdrawing }] = useWithdrawMyProfileRequestMutation();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});

  const current = (k: string) => String((profile as unknown as Record<string, unknown>)[k] ?? "");
  const start = () => {
    setForm(Object.fromEntries([...FIELDS.map((f) => [f.key, current(f.key)]), ["photoUrl", current("photoUrl")]]));
    setOpen(true);
  };
  const changed = Object.keys(form).filter((k) => form[k].trim() !== current(k).trim());

  const send = async () => {
    try {
      await submit(Object.fromEntries(changed.map((k) => [k, form[k].trim() || null]))).unwrap();
      toast.success("Sent. Your class teacher or the school office will check it.");
      setOpen(false);
    } catch (e) {
      toast.error(errMsg(e, "Couldn't send the request"));
    }
  };

  if (!state) return null;
  const { pending, lastDecision } = state;

  return (
    <div style={{ border: "1px solid var(--erp-border)", borderRadius: 12, padding: "0.9rem 1rem", background: "var(--erp-surface)", display: "flex", flexDirection: "column", gap: "0.7rem" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", alignItems: "center" }}>
        <strong style={{ flex: 1, minWidth: 200 }}>Change my details</strong>
        {state.canEditProfile && !pending && <Button size="sm" onClick={start}>Ask for a change</Button>}
      </div>

      {!state.canEditProfile && !pending && (
        <p style={{ margin: 0, fontSize: "0.88rem", color: "var(--erp-text-muted)" }}>To correct anything on your record, please contact your class teacher or the school office.</p>
      )}
      {state.canEditProfile && !pending && (
        <p style={{ margin: 0, fontSize: "0.88rem", color: "var(--erp-text-muted)" }}>
          You can ask to change your parents' names and mobile numbers, your mobile, address, blood group and photo. Your class teacher or the office checks it first.
          For your name, date of birth, Aadhaar or class, please contact the office.
        </p>
      )}

      {pending && (
        <div>
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap", marginBottom: "0.4rem" }}>
            <Badge tone="warning">Waiting for approval</Badge>
            <span style={{ fontSize: "0.85rem", color: "var(--erp-text-muted)" }}>Sent {day(pending.createdAt)}</span>
            <span style={{ flex: 1 }} />
            {state.canEditProfile && <Button size="sm" variant="outline" onClick={start}>Change request</Button>}
            <Button size="sm" variant="ghost" isLoading={withdrawing} onClick={() => withdraw().unwrap().then(() => toast.info("Request withdrawn")).catch((e) => toast.error(errMsg(e, "Couldn't withdraw")))}>
              Withdraw
            </Button>
          </div>
          <ChangesTable changes={pending.changes} />
        </div>
      )}

      {!pending && lastDecision && (
        <p style={{ margin: 0, fontSize: "0.86rem" }}>
          {lastDecision.status === "APPROVED" ? (
            <><Badge tone="success">Approved</Badge> Your last request was approved on {day(lastDecision.reviewedAt)}.</>
          ) : (
            <><Badge tone="danger">Not approved</Badge> {day(lastDecision.reviewedAt)}{lastDecision.reviewNote ? `: ${lastDecision.reviewNote}` : ""}</>
          )}
        </p>
      )}

      {open && (
        <Modal title="Ask to change my details" size="lg" onClose={() => setOpen(false)}>
          <p style={{ margin: "0 0 0.8rem", fontSize: "0.86rem", color: "var(--erp-text-muted)" }}>
            Change only what is wrong or new. {pending ? "This replaces the request you sent earlier." : ""} Mobile numbers should be 10 digits.
          </p>
          <FormGrid>
            {FIELDS.map((f) => (
              <Input key={f.key} label={f.label} inputMode={f.tel ? "tel" : undefined} value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
            ))}
          </FormGrid>
          <div style={{ marginTop: "0.8rem" }}>
            <ImageUpload label="New photo (optional)" value={form.photoUrl} onChange={(url) => setForm({ ...form, photoUrl: url })} folder="school_erp/students" />
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: "0.6rem", marginTop: "1rem" }}>
            <span style={{ flex: 1, fontSize: "0.85rem", color: "var(--erp-text-muted)" }}>{changed.length ? `${changed.length} change${changed.length === 1 ? "" : "s"}` : "Nothing changed yet"}</span>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button isLoading={sending} disabled={!changed.length} onClick={send}>Send for approval</Button>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default ChangeRequestCard;
