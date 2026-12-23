import { useState } from "react";
import { toast } from "react-toastify";
import { Button, Card, Input, Modal } from "../../../../../components/ui";
import { useGetPreviousDuesQuery, useSetPreviousDuesMutation } from "../../../../../store/api/fees.api";
import { useAppSelector } from "../../../../../store/store";
import { inr } from "./historyFormat";
import styles from "./StudentHistory.module.css";

// Previous dues carried in from the old fee records. Everyone with fee access sees them; the
// Super Admin can correct the amount (up or down) or add it for a student who has none.
// Each change keeps the payments and waivers already on it and goes to the fee audit log.
const PreviousDuesCard = ({ studentId }: { studentId: number }) => {
  const isSuperAdmin = useAppSelector((s) => s.auth.user?.role) === "SUPER_ADMIN";
  const { data } = useGetPreviousDuesQuery(studentId);
  const [save, { isLoading: saving }] = useSetPreviousDuesMutation();
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");

  // Not in use (billing start not set and nothing recorded), or nothing to show this user.
  if (!data || (!data.configured && !data.chargeId) || (!isSuperAdmin && !data.chargeId)) return null;

  const value = Number(amount);
  const amountError =
    amount === "" ? undefined : !Number.isFinite(value) || value < 0 ? "Enter 0 or more" : value < data.minimum ? `Can't be less than ${inr(data.minimum)} (already paid or waived)` : undefined;
  const canSave = amount !== "" && !amountError && value !== data.amount && reason.trim().length >= 3;

  const open = () => {
    setAmount(String(data.amount || ""));
    setReason("");
    setEditing(true);
  };
  const submit = async () => {
    try {
      const r = await save({ studentId, amount: value, reason: reason.trim() }).unwrap();
      toast.success(r.amount ? `Previous dues set to ${inr(r.amount)}` : "Previous dues removed");
      setEditing(false);
    } catch (err: any) {
      toast.error(err?.data?.message ?? "Couldn't update previous dues");
    }
  };

  return (
    <>
      <Card
        title="Previous dues"
        subtitle={`Owed from the old fee records${data.billingFrom ? `, before ${data.billingFrom}` : ""}${data.billedOn ? ` · on the ${data.billedOn} bill` : ""}`}
        action={
          isSuperAdmin && data.configured ? (
            <Button size="sm" variant="outline" onClick={open}>
              {data.chargeId ? "Edit" : "Add previous dues"}
            </Button>
          ) : undefined
        }
      >
        <div className={styles.miniStats}>
          <div className={styles.miniStat}>
            <div className={styles.miniValue}>{inr(data.amount)}</div>
            <div className={styles.muted}>Previous dues</div>
          </div>
          {!!data.waived && (
            <div className={styles.miniStat}>
              <div className={styles.miniValue}>{inr(data.waived)}</div>
              <div className={styles.muted}>Waived</div>
            </div>
          )}
          <div className={styles.miniStat}>
            <div className={`${styles.miniValue} ${styles.success}`}>{inr(data.paid)}</div>
            <div className={styles.muted}>Paid</div>
          </div>
          <div className={styles.miniStat}>
            <div className={`${styles.miniValue} ${data.outstanding ? styles.danger : styles.success}`}>{inr(data.outstanding)}</div>
            <div className={styles.muted}>Still to pay</div>
          </div>
        </div>
      </Card>

      {editing && (
        <Modal title={data.chargeId ? "Edit previous dues" : "Add previous dues"} onClose={() => setEditing(false)}>
          <p className={styles.muted}>
            The total this student owed in the old fee records{data.billingFrom ? ` before ${data.billingFrom}` : ""}. It is billed on the {data.billedOn} bill
            and shows as back dues on demand bills.
            {data.minimum > 0 && ` ${inr(data.minimum)} has already been paid or waived, so it can't be set lower than that.`} The change is recorded with your
            name and reason.
          </p>
          <Input
            label="Previous dues (₹)"
            type="number"
            min={0}
            step="1"
            inputMode="decimal"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={amountError}
            hint={data.chargeId ? `Now ${inr(data.amount)}. Enter 0 to remove them.` : undefined}
          />
          <Input label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Corrected from the old dues register" />
          <div className={styles.modalActions}>
            <Button variant="outline" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button onClick={submit} isLoading={saving} disabled={!canSave}>
              Save
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
};

export default PreviousDuesCard;
