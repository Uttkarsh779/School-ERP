import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "react-toastify";
import { Button, Card, EmptyState, Icon, PageHeader, Select, Spinner } from "../../../../components/ui";
import { useGetClassSectionsQuery, useGetMyClassSectionsQuery } from "../../../../store/api/classSections.api";
import { useGetClassSheetQuery, useSaveClassSheetMutation, type ClassSheet, type ClassSheetRow } from "../../../../store/api/studentEdit.api";
import styles from "./ClassSheetPage.module.css";

// The class teacher's class sheet: every student of their class on one page with the details
// the office allowed, already filled in. They correct what's wrong and save it all at once.
// If any row has a problem nothing is saved and those rows are marked.

const GENDERS = [{ label: "Male", value: "MALE" }, { label: "Female", value: "FEMALE" }, { label: "Other", value: "OTHER" }];
const CATEGORIES = ["GENERAL", "OBC", "SC", "ST", "EWS"].map((c) => ({ label: c === "GENERAL" ? "General" : c, value: c }));
// Column order on the sheet (only the ones the office allowed are shown).
const ORDER = [
  "rollNo", "name", "dob", "gender", "category", "houseId", "bloodGroup", "nationality",
  "fatherName", "fatherContact", "motherName", "motherContact", "contactNumber", "address",
  "aadharNumber", "apaarId", "previousSchool", "admissionDate", "transport", "previousDues",
];
const WIDTH: Record<string, string> = {
  rollNo: styles["w-sm"], gender: styles["w-md"], category: styles["w-md"], houseId: styles["w-md"], bloodGroup: styles["w-sm"],
  address: styles["w-xl"], fatherName: styles["w-lg"], motherName: styles["w-lg"], name: styles["w-lg"], previousSchool: styles["w-lg"],
  aadharNumber: styles["w-md"], apaarId: styles["w-md"], previousDues: styles["w-md"],
};

type Cells = Record<string, string>; // field -> text; transport as "villageId|routeId|other place name"
const splitT = (v: string) => {
  const [villageId = "", routeId = "", ...place] = v.split("|");
  return { villageId, routeId, otherPlace: place.join("|") };
};
const toText = (field: string, v: unknown): string => {
  if (field === "transport") {
    const t = (v ?? {}) as { villageId?: number | null; routeId?: number | null; otherPlace?: string | null };
    return `${t.villageId ?? ""}|${t.routeId ?? ""}|${t.otherPlace ?? ""}`;
  }
  return v == null ? "" : String(v);
};
const fromText = (field: string, v: string): unknown => {
  if (field === "transport") {
    const { villageId, routeId, otherPlace } = splitT(v);
    return { villageId: villageId ? Number(villageId) : null, routeId: villageId && routeId ? Number(routeId) : null, otherPlace: otherPlace.trim() || null };
  }
  if (field === "houseId") return v ? Number(v) : null;
  if (field === "previousDues") return v === "" ? 0 : Number(v);
  return v.trim() === "" ? null : v;
};
const initialCells = (row: ClassSheetRow, fields: string[]): Cells => Object.fromEntries(fields.map((f) => [f, toText(f, row.values[f])]));

const errorsOf = (e: unknown) => (e as { data?: { data?: { errors?: Record<string, string[]> } } })?.data?.data?.errors ?? null;
const messageOf = (e: unknown, fallback: string) => (e as { data?: { message?: string } })?.data?.message ?? fallback;

const ClassSheetPage = ({ admin = false }: { admin?: boolean }) => {
  const [params, setParams] = useSearchParams();
  const { data: myClasses = [], isLoading: myLoading } = useGetMyClassSectionsQuery(undefined, { skip: admin });
  const { data: allClasses = [], isLoading: allLoading } = useGetClassSectionsQuery(undefined, { skip: !admin });
  const classes = admin ? allClasses : myClasses;
  const classesLoading = admin ? allLoading : myLoading;
  const classId = Number(params.get("classSectionId")) || classes[0]?.id || 0;
  const { data: sheet, isFetching, isError, error, refetch } = useGetClassSheetQuery(classId, { skip: !classId, refetchOnMountOrArgChange: true });

  return (
    <div className={styles.page}>
      <PageHeader
        title={admin ? "Bulk Edit Class Details" : "Class details"}
        subtitle={admin ? "Edit student details, transport (village & trip), and previous dues for a whole class at once." : "Your class's student details on one page. Correct what's wrong and save once."}
        actions={
          <Link to={admin ? "/admin/students" : `/teacher/students${classId ? `?classSectionId=${classId}` : ""}`}>
            <Button variant="outline" icon={<Icon name="arrowLeft" size={14} />}>{admin ? "Students" : "My Students"}</Button>
          </Link>
        }
      />
      {classesLoading ? (
        <Spinner />
      ) : !classes.length ? (
        <Card><EmptyState title="No classes yet" description="You'll see your class here once you're made its class teacher." /></Card>
      ) : (
        <>
          {classes.length > 1 && (
            <div className={styles.top}>
              <Select
                label="Class"
                value={String(classId)}
                onChange={(e) => setParams({ classSectionId: e.target.value }, { replace: true })}
                options={classes.map((c) => ({ label: `${c.className} - ${c.section}`, value: String(c.id) }))}
              />
            </div>
          )}
          {isFetching && !sheet ? (
            <Spinner />
          ) : isError || !sheet ? (
            <Card><EmptyState title="Couldn't open the class sheet" description={messageOf(error, "Please try again.")} action={<Button variant="outline" onClick={() => refetch()}>Retry</Button>} /></Card>
          ) : sheet.state !== "ON" ? (
            <div className={styles.stopped} role="status">
              <Icon name="alert" size={22} />
              <div>
                <strong>{sheet.state === "STOPPED" ? "Editing has been stopped by the school office" : "Editing isn't turned on for you"}</strong>
                {sheet.message ?? "Please contact the school office."}
              </div>
            </div>
          ) : (
            <Sheet key={`${sheet.classSection.id}-${sheet.fields.join(",")}`} sheet={sheet} />
          )}
        </>
      )}
    </div>
  );
};

const Sheet = ({ sheet }: { sheet: ClassSheet }) => {
  const fields = useMemo(() => ORDER.filter((f) => sheet.fields.includes(f)), [sheet.fields]);
  const initial = useMemo(() => Object.fromEntries(sheet.rows.map((r) => [r.id, initialCells(r, fields)])), [sheet.rows, fields]);
  const [cells, setCells] = useState<Record<number, Cells>>(initial);
  const [rowErrors, setRowErrors] = useState<Record<string, string[]>>({});
  const [save, { isLoading: saving }] = useSaveClassSheetMutation();
  const opts = sheet.options!;

  useEffect(() => setCells(initial), [initial]);

  const changedFields = (id: number) => fields.filter((f) => cells[id]?.[f] !== initial[id]?.[f]);
  const changedRows = sheet.rows.filter((r) => changedFields(r.id).length);
  const changeCount = changedRows.reduce((t, r) => t + changedFields(r.id).length, 0);

  // Don't lose typed changes by closing the tab.
  useEffect(() => {
    if (!changeCount) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changeCount]);

  const set = (id: number, f: string, v: string) => setCells((c) => ({ ...c, [id]: { ...c[id], [f]: v } }));

  const onSave = async () => {
    const rows = changedRows.map((r) => ({ id: r.id, values: Object.fromEntries(changedFields(r.id).map((f) => [f, fromText(f, cells[r.id][f])])) }));
    try {
      const res = await save({ classSectionId: sheet.classSection.id, rows }).unwrap();
      setRowErrors({});
      toast.success(res.message ?? "Saved");
    } catch (e) {
      const errs = errorsOf(e);
      if (errs) setRowErrors(errs);
      toast.error(messageOf(e, "Couldn't save. Nothing was changed."));
    }
  };

  const input = (row: ClassSheetRow, f: string) => {
    const v = cells[row.id]?.[f] ?? "";
    const cls = `${styles.cell} ${WIDTH[f] ?? ""} ${v !== initial[row.id]?.[f] ? styles.changed : ""}`;
    const label = `${sheet.labels[f] ?? f} for ${row.name}`;
    const on = (e: { target: { value: string } }) => set(row.id, f, e.target.value);
    switch (f) {
      case "dob":
      case "admissionDate":
        return <input aria-label={label} type="date" className={cls} value={v} onChange={on} />;
      case "gender":
        return <select aria-label={label} className={cls} value={v} onChange={on}><option value="">—</option>{GENDERS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</select>;
      case "category":
        return <select aria-label={label} className={cls} value={v} onChange={on}><option value="">—</option>{CATEGORIES.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</select>;
      case "houseId":
        return <select aria-label={label} className={cls} value={v} onChange={on}><option value="">No house</option>{opts.houses.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select>;
      case "transport": {
        const { villageId, routeId, otherPlace } = splitT(v);
        const isOther = !!opts.villages.find((x) => String(x.id) === villageId)?.isOther;
        const setT = (vid: string, rid: string, place = otherPlace) => set(row.id, f, `${vid}|${vid ? rid : ""}|${vid ? place.replace(/\|/g, " ") : ""}`);
        return (
          <div>
            <div className={styles.pair}>
              <select aria-label={`Village for ${row.name}`} className={`${cls} ${styles["w-lg"]}`} value={villageId} disabled={row.transportLocked} onChange={(e) => setT(e.target.value, routeId)}>
                <option value="">Not on transport</option>
                {opts.villages.map((x) => <option key={x.id} value={x.id}>{x.isOther ? x.name : `${x.name} (₹${x.monthlyFee})`}</option>)}
              </select>
              <select aria-label={`Vehicle trip for ${row.name}`} className={`${cls} ${styles["w-sm"]}`} value={routeId} disabled={!villageId} onChange={(e) => setT(villageId, e.target.value)}>
                <option value="">Village&apos;s trip</option>
                {opts.routes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </div>
            {isOther && (
              <input
                aria-label={`Place name for ${row.name}`}
                className={`${cls} ${styles["w-lg"]}`}
                placeholder="Write the place name"
                value={otherPlace}
                onChange={(e) => setT(villageId, routeId, e.target.value)}
              />
            )}
            {row.transportLocked && <span className={styles.hint}>Already billed: ask the office to change the village</span>}
          </div>
        );
      }
      case "previousDues":
        return (
          <div>
            <input aria-label={label} type="number" min={row.duesMinimum} step="1" inputMode="decimal" className={cls} value={v} onChange={on} />
            {row.duesMinimum > 0 && <span className={styles.hint}>₹{row.duesMinimum} already paid</span>}
          </div>
        );
      case "fatherContact":
      case "motherContact":
      case "contactNumber":
        return <input aria-label={label} inputMode="tel" maxLength={13} className={cls} value={v} onChange={on} />;
      case "aadharNumber":
        return <input aria-label={label} inputMode="numeric" maxLength={14} className={cls} value={v} onChange={on} placeholder="12 digits" />;
      default:
        return <input aria-label={label} className={cls} value={v} onChange={on} />;
    }
  };

  if (!sheet.rows.length) return <Card><EmptyState title="No students in this class" /></Card>;

  return (
    <>
      <p className={styles.note}>
        {sheet.classSection.label} · {sheet.rows.length} students. Changed boxes turn yellow. Nothing is saved until you press <strong>Save all</strong>.
        {fields.includes("aadharNumber") && " To remove an Aadhaar or APAAR number, ask the office (an empty box keeps the number)."}
        {fields.includes("previousDues") && ` Old dues are the amount from the old fee records${sheet.duesBilledOn ? `, billed on the ${sheet.duesBilledOn} bill` : ""}.`}
        {" "}Every change is saved with your name.
      </p>
      <div className={styles.scroller}>
        <table className={styles.sheet}>
          <thead>
            <tr>
              <th className={styles.sticky}>Student</th>
              {fields.map((f) => <th key={f}>{sheet.labels[f] ?? f}</th>)}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((r) => {
              const errs = rowErrors[String(r.id)];
              return (
                <tr key={r.id} className={errs ? styles.errorRow : undefined}>
                  <td className={styles.sticky}>
                    <div className={styles.who}>
                      <strong>{r.rollNo ? `${r.rollNo}. ` : ""}{r.name}</strong>
                      <small>Reg no {r.admissionNo}</small>
                      {errs && errs.map((m) => <div key={m} className={styles.errorText}>{m}</div>)}
                    </div>
                  </td>
                  {fields.map((f) => <td key={f}>{input(r, f)}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className={styles.bar}>
        <span className={styles.barText}>
          {changeCount ? `${changeCount} change${changeCount === 1 ? "" : "s"} in ${changedRows.length} student${changedRows.length === 1 ? "" : "s"} — not saved yet` : "No changes yet"}
        </span>
        <Button variant="ghost" disabled={!changeCount || saving} onClick={() => { setCells(initial); setRowErrors({}); }}>Undo all</Button>
        <Button isLoading={saving} disabled={!changeCount} onClick={onSave}>Save all</Button>
      </div>
    </>
  );
};

export default ClassSheetPage;
