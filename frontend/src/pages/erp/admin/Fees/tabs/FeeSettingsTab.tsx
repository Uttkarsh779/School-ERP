import { useEffect, useMemo, useState } from "react";
import { toast } from "react-toastify";
import { Badge, Button, Card, ConfirmDialog, Input, Select, Spinner } from "../../../../../components/ui";
import { useGetSessionsQuery } from "../../../../../store/api/sessions.api";
import {
  useCreateFeeHeadMutation,
  useCreateLateFeeRuleMutation,
  useDeleteFeeHeadMutation,
  useGetBillingSettingsQuery,
  useGetFeeHeadsQuery,
  useGetLateFeeRulesQuery,
  useSetLateFeeActiveMutation,
  useUpdateFeeHeadMutation,
} from "../../../../../store/api/fees.api";
import { fmtDate, getErrorMessage, inr } from "../feeUtils";
import BillingSettingsCard from "./BillingSettingsCard";
import styles from "../Fees.module.css";

type Slab = { uptoDays: string; amount: string };
type RuleView = { feeType: string; amount: unknown; gracePeriodDays: number; fineAfterDay?: number | null; slabsJson: string | null };

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

const describeRule = (r: RuleView) => {
  const when = r.fineAfterDay ? `after the ${ordinal(r.fineAfterDay)} of the month` : `after ${r.gracePeriodDays} grace day(s)`;
  if (r.feeType === "FIXED") return `${inr(Number(r.amount))} once, ${when}`;
  if (r.feeType === "DAILY") return `${inr(Number(r.amount))} per day ${when}`;
  try {
    const slabs = JSON.parse(r.slabsJson ?? "[]") as Array<{ uptoDays: number | null; amount: number }>;
    return (
      `${when[0].toUpperCase()}${when.slice(1)}: ` +
      slabs.map((s) => (s.uptoDays === null ? `beyond → ${inr(s.amount)}` : `up to ${s.uptoDays} days late → ${inr(s.amount)}`)).join(", ")
    );
  } catch {
    return "Slab rule";
  }
};

const DEFAULT_SLABS: Slab[] = [
  { uptoDays: "10", amount: "" },
  { uptoDays: "", amount: "" },
];

// Monthly billing, fee heads (what can be charged) and the late-fee rule per session — the rule used by
// every dues screen and payment (see backend lateFeeService). The late fine has an On/Off switch; while
// it is off the rule can't be changed (turn it on first).
const FeeSettingsTab = ({ isSuperAdmin }: { isSuperAdmin: boolean }) => {
  const { data: heads = [], isLoading: headsLoading } = useGetFeeHeadsQuery();
  const [createHead, { isLoading: creatingHead }] = useCreateFeeHeadMutation();
  const [updateHead, { isLoading: updatingHead }] = useUpdateFeeHeadMutation();
  const [deleteHead, { isLoading: deletingHead }] = useDeleteFeeHeadMutation();
  const [headForm, setHeadForm] = useState({ id: 0, name: "", code: "", description: "" });
  const [pendingDelete, setPendingDelete] = useState<IFeeHead | null>(null);

  const { data: sessions } = useGetSessionsQuery();
  const [sessionId, setSessionId] = useState("");
  const session = useMemo(
    () => sessions?.find((s) => s.id === Number(sessionId)) ?? sessions?.find((s) => s.isCurrent) ?? sessions?.[0],
    [sessions, sessionId]
  );
  const { data: rules = [], isFetching: rulesLoading } = useGetLateFeeRulesQuery(session?.id ?? 0, { skip: !session });
  const { data: billing } = useGetBillingSettingsQuery();
  const dueDay = billing?.dueDay ?? 10;
  const [createRule, { isLoading: savingRule }] = useCreateLateFeeRuleMutation();
  const [setLateFeeActive, { isLoading: switching }] = useSetLateFeeActiveMutation();
  const [confirmSwitch, setConfirmSwitch] = useState<null | boolean>(null);
  const [startingNew, setStartingNew] = useState(false); // "Turn on" with no rule saved yet: show the form
  const [rule, setRule] = useState({ feeType: "FIXED", amount: "", day: "" });
  const [slabs, setSlabs] = useState<Slab[]>(DEFAULT_SLABS);

  const activeRule = rules[0];
  const fineOn = Boolean(activeRule?.isActive);
  const canEdit = fineOn || (!activeRule && startingNew);

  // The form starts from the rule in effect, so changing one thing doesn't mean retyping the rest.
  useEffect(() => {
    setStartingNew(false);
    if (!activeRule) {
      setRule({ feeType: "FIXED", amount: "", day: "" });
      setSlabs(DEFAULT_SLABS);
      return;
    }
    setRule({ feeType: activeRule.feeType, amount: activeRule.feeType === "SLAB" ? "" : String(Number(activeRule.amount)), day: activeRule.fineAfterDay ? String(activeRule.fineAfterDay) : "" });
    try {
      const parsed = JSON.parse(activeRule.slabsJson ?? "[]") as Array<{ uptoDays: number | null; amount: number }>;
      setSlabs(parsed.length ? parsed.map((x) => ({ uptoDays: x.uptoDays === null ? "" : String(x.uptoDays), amount: String(x.amount) })) : DEFAULT_SLABS);
    } catch {
      setSlabs(DEFAULT_SLABS);
    }
  }, [activeRule]);

  const saveRule = async () => {
    if (!session) return;
    const day = Number(rule.day);
    if (rule.day === "" || !Number.isInteger(day) || day < 1 || day > 28) return toast.error("Enter the date after which the late fine applies (1 to 28)");
    if (day < dueDay) return toast.error(`Fees are due on day ${dueDay}, so the late fine can't start before that. Choose ${dueDay} or later.`);
    try {
      if (rule.feeType === "SLAB") {
        const parsed = slabs
          .filter((x) => x.amount !== "")
          .map((x) => ({ uptoDays: x.uptoDays === "" ? null : Number(x.uptoDays), amount: Number(x.amount) }));
        if (parsed.length === 0) return toast.error("Add at least one slab with an amount");
        await createRule({ sessionId: session.id, fineAfterDay: day, feeType: "SLAB", amount: 0, slabsJson: parsed }).unwrap();
      } else {
        const amount = Number(rule.amount);
        if (rule.amount === "" || !(amount > 0)) return toast.error("Enter the late fine amount");
        await createRule({ sessionId: session.id, fineAfterDay: day, feeType: rule.feeType, amount }).unwrap();
      }
      toast.success(fineOn ? "Late-fee rule saved" : "Late-fee rule saved and late fine turned on");
    } catch (e) {
      toast.error(getErrorMessage(e, "Couldn't save the rule"));
    }
  };

  const saveHead = async () => {
    if (!headForm.name.trim() || !headForm.code.trim()) return toast.error("Name and code are required");
    const body = { name: headForm.name.trim(), code: headForm.code.trim().toUpperCase(), description: headForm.description.trim() || undefined };
    try {
      if (headForm.id) await updateHead({ id: headForm.id, body }).unwrap();
      else await createHead(body).unwrap();
      toast.success(headForm.id ? "Fee head updated" : "Fee head added");
      setHeadForm({ id: 0, name: "", code: "", description: "" });
    } catch (e) {
      toast.error(getErrorMessage(e, "Couldn't save the fee head"));
    }
  };

  return (
    <div className={styles.twoCol}>
      <BillingSettingsCard />

      <Card title="Late-fee rule" subtitle="Applied automatically to every overdue fee; shown on all dues screens and receipts">
        <div className={styles.formStack}>
          <Select
            label="Session"
            value={session ? String(session.id) : ""}
            onChange={(e) => setSessionId(e.target.value)}
            options={(sessions ?? []).map((s) => ({ label: `${s.name}${s.isCurrent ? " (current)" : ""}`, value: String(s.id) }))}
          />
          {rulesLoading ? (
            <Spinner />
          ) : (
            <div className={`${styles.notice} ${fineOn ? "" : styles.noticeWarn}`}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", justifyContent: "space-between" }}>
                <div>
                  <strong>Late fine:</strong> <Badge tone={fineOn ? "success" : "neutral"}>{fineOn ? "ON" : "OFF"}</Badge>{" "}
                  {fineOn ? describeRule(activeRule!) : "No late fine is charged, and demand bills print no due date or fine note."}
                  {activeRule && (
                    <div className={styles.muted}>
                      {fineOn ? `Set ${fmtDate(activeRule.createdAt)}` : `Saved rule (not in use): ${describeRule(activeRule)}`}
                    </div>
                  )}
                </div>
                {fineOn ? (
                  <Button size="sm" variant="outline" onClick={() => setConfirmSwitch(false)} isLoading={switching}>Turn off</Button>
                ) : activeRule ? (
                  <Button size="sm" onClick={() => setConfirmSwitch(true)} isLoading={switching}>Turn on</Button>
                ) : !startingNew ? (
                  <Button size="sm" onClick={() => setStartingNew(true)}>Turn on</Button>
                ) : null}
              </div>
            </div>
          )}

          {!rulesLoading && !canEdit && (
            <p className={styles.muted}>The late fine is off, so the rule can't be changed. Turn it on first to change it.</p>
          )}

          {!rulesLoading && canEdit && (
            <>
              {!activeRule && <p className={styles.muted}>Set the rule, then save it to turn the late fine on.</p>}
              <div className={styles.filters} style={{ marginBottom: 0 }}>
                <Select
                  label="Type"
                  value={rule.feeType}
                  onChange={(e) => setRule({ ...rule, feeType: e.target.value })}
                  options={[
                    { label: "Fixed (charged once)", value: "FIXED" },
                    { label: "Per day", value: "DAILY" },
                    { label: "Slabs by days late", value: "SLAB" },
                  ]}
                />
                <Input
                  label="Fine after date (1–28)"
                  inputMode="numeric"
                  value={rule.day}
                  onChange={(e) => setRule({ ...rule, day: e.target.value.replace(/\D/g, "").slice(0, 2) })}
                  placeholder={`e.g. ${Math.max(15, dueDay)}`}
                  hint={
                    rule.day && Number(rule.day) >= 1 && Number(rule.day) <= 28
                      ? `Pay by the ${ordinal(Number(rule.day))} of each bill's month; the fine starts the next day`
                      : `Fees are due on day ${dueDay}, so choose ${dueDay} or later`
                  }
                />
                {rule.feeType !== "SLAB" && (
                  <Input
                    label={rule.feeType === "DAILY" ? "Amount per day (₹)" : "Amount (₹)"}
                    inputMode="decimal"
                    value={rule.amount}
                    onChange={(e) => setRule({ ...rule, amount: e.target.value })}
                  />
                )}
              </div>

              {rule.feeType === "SLAB" && (
                <table className={styles.itemsTable}>
                  <thead>
                    <tr>
                      <th>Up to days late</th>
                      <th>Late fee (₹)</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {slabs.map((x, i) => (
                      <tr key={i}>
                        <td>
                          <input
                            className={styles.cellInput}
                            inputMode="numeric"
                            placeholder="Leave empty = no limit"
                            value={x.uptoDays}
                            onChange={(e) => setSlabs(slabs.map((y, j) => (j === i ? { ...y, uptoDays: e.target.value } : y)))}
                          />
                        </td>
                        <td>
                          <input
                            className={styles.cellInput}
                            inputMode="decimal"
                            value={x.amount}
                            onChange={(e) => setSlabs(slabs.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))}
                          />
                        </td>
                        <td>
                          <Button size="sm" variant="ghost" onClick={() => setSlabs(slabs.filter((_, j) => j !== i))}>Remove</Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {rule.feeType === "SLAB" && (
                <Button size="sm" variant="outline" onClick={() => setSlabs([...slabs, { uptoDays: "", amount: "" }])}>+ Add slab</Button>
              )}
              <div className={styles.formActions} style={{ marginTop: 0 }}>
                {!activeRule && (
                  <Button variant="ghost" onClick={() => setStartingNew(false)}>Cancel</Button>
                )}
                <Button onClick={saveRule} isLoading={savingRule} disabled={!session}>{fineOn ? "Save rule" : "Save rule and turn on"}</Button>
              </div>
              <p className={styles.muted}>Days late are counted from the date above. Turning the fine off keeps the rule, so turning it on again uses the same rule.</p>
            </>
          )}
        </div>
      </Card>

      <Card title="Fee heads" subtitle="Types of fee that can be charged (Tuition, Annual, Exam…)">
        <div className={styles.formStack}>
          {headsLoading ? (
            <Spinner />
          ) : heads.length === 0 ? (
            <p className={styles.muted}>No fee heads yet.</p>
          ) : (
            <ul className={styles.list}>
              {heads.map((h) => (
                <li key={h.id} className={styles.listItem}>
                  <div className={styles.listMain}>
                    <div className={styles.itemTitle}>
                      {h.name} <Badge tone="neutral">{h.code}</Badge>
                    </div>
                    {h.description && <div className={styles.muted}>{h.description}</div>}
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setHeadForm({ id: h.id, name: h.name, code: h.code, description: h.description ?? "" })}>
                    Edit
                  </Button>
                  {isSuperAdmin && (
                    <Button size="sm" variant="ghost" onClick={() => setPendingDelete(h)}>
                      Delete
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className={styles.filters} style={{ marginBottom: 0 }}>
            <Input label="Name" value={headForm.name} onChange={(e) => setHeadForm({ ...headForm, name: e.target.value })} placeholder="e.g. Tuition Fee" />
            <Input label="Code" value={headForm.code} onChange={(e) => setHeadForm({ ...headForm, code: e.target.value })} placeholder="e.g. TUITION" />
            <div className={styles.wide}>
              <Input label="Description" value={headForm.description} onChange={(e) => setHeadForm({ ...headForm, description: e.target.value })} />
            </div>
          </div>
          <div className={styles.formActions} style={{ marginTop: 0 }}>
            {headForm.id !== 0 && (
              <Button variant="ghost" onClick={() => setHeadForm({ id: 0, name: "", code: "", description: "" })}>Cancel edit</Button>
            )}
            <Button onClick={saveHead} isLoading={creatingHead || updatingHead}>{headForm.id ? "Save changes" : "Add fee head"}</Button>
          </div>
          <p className={styles.muted}>Renaming a fee head keeps all past bills and receipts linked to it.</p>
        </div>
      </Card>

      {confirmSwitch !== null && session && (
        <ConfirmDialog
          title={confirmSwitch ? "Turn the late fine on?" : "Turn the late fine off?"}
          message={
            confirmSwitch
              ? `From now on, unpaid fees in ${session.name} past their due date get a late fine: ${activeRule ? describeRule(activeRule) : ""}.`
              : `No late fine will be charged on unpaid fees in ${session.name}. Fines already collected stay on their receipts.`
          }
          confirmLabel={confirmSwitch ? "Turn on" : "Turn off"}
          isLoading={switching}
          onCancel={() => setConfirmSwitch(null)}
          onConfirm={async () => {
            try {
              await setLateFeeActive({ sessionId: session.id, active: confirmSwitch }).unwrap();
              toast.success(confirmSwitch ? "Late fine turned on" : "Late fine turned off");
            } catch (e) {
              toast.error(getErrorMessage(e, "Couldn't change the late fine"));
            } finally {
              setConfirmSwitch(null);
            }
          }}
        />
      )}

      {pendingDelete && (
        <ConfirmDialog
          title="Delete fee head?"
          message={`"${pendingDelete.name}" can only be deleted if it has never been charged. Otherwise, rename it instead.`}
          confirmLabel="Delete"
          isLoading={deletingHead}
          onCancel={() => setPendingDelete(null)}
          onConfirm={async () => {
            try {
              await deleteHead(pendingDelete.id).unwrap();
              toast.success("Fee head deleted");
            } catch (e) {
              toast.error(getErrorMessage(e, "This fee head is in use — rename it instead"));
            } finally {
              setPendingDelete(null);
            }
          }}
        />
      )}
    </div>
  );
};

export default FeeSettingsTab;
