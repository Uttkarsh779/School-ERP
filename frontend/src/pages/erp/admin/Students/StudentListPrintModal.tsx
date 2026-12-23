import { useState } from "react";
import { Button, Modal } from "../../../../components/ui";
import { useGetPublicWebsiteDataQuery } from "../../../../store/api/cms.api";
import {
  DEFAULT_STUDENT_LIST_COLUMNS,
  STUDENT_LIST_COLUMNS,
  printStudentList,
} from "../../../../components/shared/Print/studentListPrint";

const STORE_KEY = "studentListPrint.columns";
const PAGE_KEY = "studentListPrint.newPagePerClass";

const savedColumns = () => {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null");
    if (Array.isArray(v) && v.length) return v.filter((k) => STUDENT_LIST_COLUMNS.some((c) => c.key === k)) as string[];
  } catch {
    /* fall back to the defaults */
  }
  return DEFAULT_STUDENT_LIST_COLUMNS;
};

// Pick the columns, then preview the list exactly as filtered on the Student Directory.
// The last choice is remembered on this computer.
const StudentListPrintModal = ({ students, filterLabel, onClose }: { students: IStudent[]; filterLabel: string; onClose: () => void }) => {
  const { data: website } = useGetPublicWebsiteDataQuery();
  const [cols, setCols] = useState<string[]>(savedColumns);
  const [newPage, setNewPage] = useState(() => localStorage.getItem(PAGE_KEY) !== "false");
  const classCount = new Set(students.map((s) => s.classSectionId)).size;

  const toggle = (key: string) => setCols((c) => (c.includes(key) ? c.filter((k) => k !== key) : [...c, key]));
  const preview = () => {
    localStorage.setItem(STORE_KEY, JSON.stringify(cols));
    localStorage.setItem(PAGE_KEY, String(newPage));
    printStudentList({ school: website?.settings, students, columnKeys: cols, filterLabel, newPagePerClass: newPage });
    onClose();
  };

  return (
    <Modal title="Print student list" onClose={onClose}>
      <p style={{ margin: "0 0 0.8rem", fontSize: "0.9rem", color: "var(--erp-text-muted)" }}>
        <strong style={{ color: "var(--erp-text)" }}>{students.length} student{students.length === 1 ? "" : "s"}</strong> · {filterLabel}
        {classCount > 1 ? ` · ${classCount} classes, printed class by class in roll order` : " · in roll order"}
      </p>
      <div style={{ fontSize: "0.82rem", fontWeight: 700, marginBottom: "0.4rem" }}>Columns</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: "0.35rem 0.8rem" }}>
        {STUDENT_LIST_COLUMNS.map((c) => (
          <label key={c.key} style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", fontSize: "0.9rem", cursor: "pointer" }}>
            <input type="checkbox" checked={cols.includes(c.key)} onChange={() => toggle(c.key)} />
            {c.label}
          </label>
        ))}
      </div>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", margin: "0.6rem 0 0.2rem" }}>
        <Button size="sm" variant="ghost" type="button" onClick={() => setCols(DEFAULT_STUDENT_LIST_COLUMNS)}>Standard columns</Button>
        <Button size="sm" variant="ghost" type="button" onClick={() => setCols(["rollNo", "name", "admissionNo", "fatherName", "sign"])}>Sign-off sheet</Button>
      </div>
      {classCount > 1 && (
        <label style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", fontSize: "0.9rem", marginTop: "0.6rem", cursor: "pointer" }}>
          <input type="checkbox" checked={newPage} onChange={(e) => setNewPage(e.target.checked)} />
          Start each class on a new page
        </label>
      )}
      <p style={{ margin: "0.8rem 0 0", fontSize: "0.8rem", color: "var(--erp-text-muted)", lineHeight: 1.45 }}>
        More than 8 columns print in landscape. Aadhaar numbers are never printed on this list. The list has children's personal details: keep printed copies in the office.
      </p>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem", marginTop: "1rem" }}>
        <Button variant="outline" type="button" onClick={onClose}>Cancel</Button>
        <Button type="button" onClick={preview} disabled={!cols.length || !students.length}>Preview</Button>
      </div>
    </Modal>
  );
};

export default StudentListPrintModal;
