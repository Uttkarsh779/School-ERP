import { useEffect, useState } from "react";
import { toast } from "react-toastify";
import { Button, EmptyState, Modal, Spinner } from "../../../../components/ui";
import { useGetTermRemarksQuery, useSaveTermRemarksMutation } from "../../../../store/api/examPlan.api";
import styles from "./AdminExamsPage.module.css";

// Class teacher: the term's report-card remark and co-scholastic grades for each student
// (CBSE: 3-point A–C for up to Class 8, 5-point A–E for Classes 9–10, set by the scheme).
// Others see it read-only.

const AREAS = [
  ["workEducation", "Work Ed."],
  ["artEducation", "Art Ed."],
  ["healthPhysical", "Health & PE"],
  ["discipline", "Discipline"],
] as const;

const PRESET_REMARKS = [
  "Excellent performance! Keep it up.",
  "Very good progress across all subjects.",
  "Good effort; can do even better with regular practice.",
  "Consistent and sincere in classwork.",
  "Active participant in class and co-curricular activities.",
  "Needs to focus more on written work and revision.",
  "Needs regular attendance and extra effort.",
  "Satisfactory; scope for improvement.",
];

type Row = Record<string, string>;

const TermRemarksEditor = ({ classSectionId, term, onClose }: { classSectionId: number; term: number; onClose: () => void }) => {
  const { data, isLoading, isError, refetch } = useGetTermRemarksQuery({ classSectionId, term }, { refetchOnMountOrArgChange: true });
  const [save, { isLoading: saving }] = useSaveTermRemarksMutation();
  const [rows, setRows] = useState<Record<number, Row>>({});
  const [bulkRemark, setBulkRemark] = useState("");

  useEffect(() => {
    if (data)
      setRows(Object.fromEntries(data.students.map((s) => [s.studentId, { remark: s.remark ?? "", ...Object.fromEntries(AREAS.map(([k]) => [k, (s as any)[k] ?? ""])) }])));
  }, [data]);

  const set = (id: number, k: string, v: string) => setRows((r) => ({ ...r, [id]: { ...r[id], [k]: v } }));
  // Most students get the same grade; fill the empty boxes, then change the few that differ.
  const fillBlank = (grade: string) =>
    setRows((r) => Object.fromEntries(Object.entries(r).map(([id, row]) => [id, { ...row, ...Object.fromEntries(AREAS.filter(([k]) => !row[k]).map(([k]) => [k, grade])) }])));
  const fillBlankRemark = (text: string) => {
    if (!text) return;
    setRows((r) => Object.fromEntries(Object.entries(r).map(([id, row]) => [id, row.remark?.trim() ? row : { ...row, remark: text }])));
  };
  const onSave = async () => {
    try {
      await save({ classSectionId, term, rows: Object.entries(rows).map(([studentId, r]) => ({ studentId: Number(studentId), ...r })) }).unwrap();
      toast.success("Remarks saved");
      onClose();
    } catch (e: any) {
      toast.error(e?.data?.message ?? "Couldn't save the remarks");
    }
  };

  return (
    <Modal title={data ? `Remarks & co-scholastic — ${data.classSection.className} - ${data.classSection.section}${data.terms === 1 ? "" : `, Term ${term}`}` : "Remarks"} onClose={onClose} size="xl">
      {isLoading ? (
        <Spinner />
      ) : isError || !data ? (
        <EmptyState title="Couldn't load the remarks" action={<Button onClick={() => refetch()}>Retry</Button>} />
      ) : (
        <div className={styles.admitForm}>
          <p className={styles.admitHint}>
            Grades: {data.grades.join(", ")} ({data.coScale === 5 ? "5-point scale" : "A Outstanding, B Very good, C Fair"}).
            {!data.canEdit && " Only the class teacher can change these, and only until the result is published."}
          </p>
          {data.canEdit && (
            <>
              <div className={styles.fillRow}>
                <span>Fill empty grades with</span>
                {data.grades.map((g) => (
                  <button key={g} type="button" className={styles.quietBtn} onClick={() => fillBlank(g)}>
                    {g}
                  </button>
                ))}
              </div>
              <div className={styles.fillRow}>
                <span>Fill empty remarks with</span>
                <select
                  className={styles.fillRemarkSelect}
                  value={bulkRemark}
                  onChange={(e) => {
                    const val = e.target.value;
                    setBulkRemark(val);
                    fillBlankRemark(val);
                  }}
                  aria-label="Fill empty remarks with preset"
                >
                  <option value="">Choose a remark…</option>
                  {PRESET_REMARKS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {/* Desktop table view */}
          <div className={`${styles.admitTableWrap} ${styles.remarksDesktopOnly}`}>
            <table className={styles.admitTable}>
              <thead>
                <tr>
                  <th>Roll</th>
                  <th>Student</th>
                  {AREAS.map(([k, label]) => (
                    <th key={k}>{label}</th>
                  ))}
                  <th>Remark</th>
                </tr>
              </thead>
              <tbody>
                {data.students.map((s) => {
                  const currentRemark = rows[s.studentId]?.remark ?? "";
                  const matchedPreset = PRESET_REMARKS.includes(currentRemark) ? currentRemark : "";
                  return (
                    <tr key={s.studentId}>
                      <td>{s.rollNo}</td>
                      <td>{s.name}</td>
                      {AREAS.map(([k]) => (
                        <td key={k}>
                          <select value={rows[s.studentId]?.[k] ?? ""} disabled={!data.canEdit} onChange={(e) => set(s.studentId, k, e.target.value)} aria-label={`${s.name} ${k}`}>
                            <option value="">—</option>
                            {data.grades.map((g) => (
                              <option key={g} value={g}>
                                {g}
                              </option>
                            ))}
                          </select>
                        </td>
                      ))}
                      <td>
                        <div className={styles.remarkCell}>
                          {data.canEdit && (
                            <select
                              className={styles.presetSelect}
                              value={matchedPreset}
                              onChange={(e) => {
                                if (e.target.value) set(s.studentId, "remark", e.target.value);
                              }}
                              aria-label={`${s.name} preset remark`}
                            >
                              <option value="">Quick remark…</option>
                              {PRESET_REMARKS.map((p) => (
                                <option key={p} value={p}>
                                  {p}
                                </option>
                              ))}
                            </select>
                          )}
                          <input
                            type="text"
                            maxLength={400}
                            placeholder="Add or edit remark…"
                            className={styles.remarkInput}
                            value={currentRemark}
                            disabled={!data.canEdit}
                            onChange={(e) => set(s.studentId, "remark", e.target.value)}
                            aria-label={`${s.name} remark`}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile card view */}
          <div className={styles.remarksCards}>
            {data.students.map((s) => {
              const currentRemark = rows[s.studentId]?.remark ?? "";
              const matchedPreset = PRESET_REMARKS.includes(currentRemark) ? currentRemark : "";
              return (
                <div key={s.studentId} className={styles.remarkCard}>
                  <div className={styles.remarkCardHead}>
                    <span className={styles.remarkCardRoll}>Roll {s.rollNo}</span>
                    <span>{s.name}</span>
                  </div>
                  <div className={styles.areaGrid}>
                    {AREAS.map(([k, label]) => {
                      const val = rows[s.studentId]?.[k] ?? "";
                      return (
                        <div key={k} className={styles.areaBox}>
                          <span className={styles.areaLabel}>{label}</span>
                          <div className={styles.gradePills}>
                            {data.grades.map((g) => (
                              <button
                                key={g}
                                type="button"
                                disabled={!data.canEdit}
                                className={`${styles.gradePill} ${val === g ? styles.gradePillActive : ""}`}
                                onClick={() => set(s.studentId, k, val === g ? "" : g)}
                                aria-label={`${s.name} ${label} ${g}`}
                                aria-pressed={val === g}
                              >
                                {g}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className={styles.remarkCell}>
                    {data.canEdit && (
                      <select
                        className={styles.presetSelect}
                        value={matchedPreset}
                        onChange={(e) => {
                          if (e.target.value) set(s.studentId, "remark", e.target.value);
                        }}
                        aria-label={`${s.name} preset remark`}
                      >
                        <option value="">Preset remark (or type custom below)…</option>
                        {PRESET_REMARKS.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      type="text"
                      maxLength={400}
                      placeholder="Write custom remark…"
                      className={styles.remarkInput}
                      value={currentRemark}
                      disabled={!data.canEdit}
                      onChange={(e) => set(s.studentId, "remark", e.target.value)}
                      aria-label={`${s.name} remark`}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className={styles.admitActions}>
            <Button variant="ghost" onClick={onClose}>
              {data.canEdit ? "Cancel" : "Close"}
            </Button>
            {data.canEdit && (
              <Button onClick={onSave} isLoading={saving}>
                Save remarks
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
};

export default TermRemarksEditor;
