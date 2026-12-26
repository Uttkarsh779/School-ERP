// Printed student list (A4): whatever the Student Directory shows (class, status, search),
// with the columns the office ticks. Several classes print class by class, each on its own
// page if asked. Always opens the preview first; print or "Save as PDF" from there.

import { esc, LETTERHEAD_CSS, letterheadHtml, previewHtml, type PrintSchool } from "./printDocument";

const fmtDate = (v?: string | null) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }) : "");
const titleCase = (v?: string | null) => (v ? v.charAt(0) + v.slice(1).toLowerCase() : "");

export interface StudentListColumn {
  key: string;
  label: string;
  value: (s: IStudent) => string;
  weight: number; // share of the page width, relative to the other chosen columns
  nowrap?: boolean; // short codes and numbers: keep on one line
  blank?: boolean; // an empty column to fill by hand
}

// Every column the office can choose from. Aadhaar is left out on purpose: a paper list
// gets passed around, and the full number shouldn't travel with it.
export const STUDENT_LIST_COLUMNS: StudentListColumn[] = [
  { key: "rollNo", nowrap: true, label: "Roll", value: (s) => s.rollNo ?? "", weight: 5 },
  { key: "name", label: "Name", value: (s) => s.name, weight: 16 },
  { key: "admissionNo", nowrap: true, label: "Reg No", value: (s) => s.admissionNo, weight: 9 },
  { key: "class", nowrap: true, label: "Class", value: (s) => (s.classSection ? `${s.classSection.className} ${s.classSection.section}` : ""), weight: 6 },
  { key: "fatherName", label: "Father's name", value: (s) => s.fatherName ?? "", weight: 14 },
  { key: "motherName", label: "Mother's name", value: (s) => s.motherName ?? "", weight: 13 },
  { key: "mobile", nowrap: true, label: "Mobile", value: (s) => s.fatherContact || s.contactNumber || s.motherContact || "", weight: 10 },
  { key: "dob", nowrap: true, label: "Date of birth", value: (s) => fmtDate(s.dob), weight: 8 },
  { key: "gender", label: "Gender", value: (s) => titleCase(s.gender), weight: 6 },
  { key: "category", label: "Category", value: (s) => s.category ?? "", weight: 6 },
  { key: "bloodGroup", nowrap: true, label: "Blood group", value: (s) => s.bloodGroup ?? "", weight: 5 },
  { key: "admissionDate", nowrap: true, label: "Admission date", value: (s) => fmtDate(s.admissionDate), weight: 8 },
  { key: "house", label: "House", value: (s) => s.house?.name ?? "", weight: 8 },
  { key: "village", label: "Village / location", value: (s) => s.transportAssignments?.[0]?.otherPlace || s.transportAssignments?.[0]?.village?.name || "", weight: 12 },
  { key: "bus", nowrap: true, label: "Vehicle", value: (s) => (s.transportRoute ?? s.transportAssignments?.[0]?.village?.route)?.routeName ?? "", weight: 5 },
  { key: "address", label: "Address", value: (s) => s.address ?? "", weight: 18 },
  { key: "status", label: "Status", value: (s) => (s.isActive ? "Active" : "Left"), weight: 5 },
  { key: "sign", label: "Signature / remarks", value: () => "", weight: 14, blank: true },
];

export const DEFAULT_STUDENT_LIST_COLUMNS = ["rollNo", "name", "admissionNo", "class", "fatherName", "mobile", "village", "bus"];

// NUR < LKG < UKG < I … XII (the school's own names), then "Class 4"-style names, then the rest.
const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12 };
export const classRank = (name = "") => {
  const n = name.trim().toUpperCase();
  if (/PLAY|PRE[\s-]*NUR/.test(n)) return 1;
  if (/^NUR/.test(n)) return 2 + (/\bII\b/.test(n) ? 0.5 : 0);
  if (/LKG/.test(n)) return 3;
  if (/UKG|^KG/.test(n)) return 4;
  if (ROMAN[n]) return 100 + ROMAN[n];
  const d = n.match(/\d+/);
  return d ? 100 + Number(d[0]) : 999;
};
const rollNum = (r?: string | null) => {
  const n = parseInt(r ?? "", 10);
  return Number.isNaN(n) ? Number.MAX_SAFE_INTEGER : n;
};

export const sortStudentsForList = (list: IStudent[]) =>
  [...list].sort(
    (a, b) =>
      classRank(a.classSection?.className) - classRank(b.classSection?.className) ||
      (a.classSection?.className ?? "").localeCompare(b.classSection?.className ?? "") ||
      (a.classSection?.section ?? "").localeCompare(b.classSection?.section ?? "") ||
      rollNum(a.rollNo) - rollNum(b.rollNo) ||
      a.name.localeCompare(b.name)
  );

export type StudentListOptions = {
  school?: PrintSchool | null;
  students: IStudent[];
  columnKeys: string[];
  filterLabel: string; // e.g. "VII A · Active · search “kumar”"
  newPagePerClass: boolean;
};

export const studentListDocument = (opts: StudentListOptions) => {
  const school = opts.school ?? {};
  const columns = STUDENT_LIST_COLUMNS.filter((c) => opts.columnKeys.includes(c.key));
  const sorted = sortStudentsForList(opts.students);

  // Group by class-section, keeping the sorted order.
  const groups: Array<{ label: string; rows: IStudent[] }> = [];
  for (const s of sorted) {
    const label = s.classSection ? `${s.classSection.className} ${s.classSection.section}` : "No class";
    if (groups[groups.length - 1]?.label !== label) groups.push({ label, rows: [] });
    groups[groups.length - 1].rows.push(s);
  }
  const single = groups.length === 1;
  const total = columns.reduce((t, c) => t + c.weight, 0) || 1;
  const head = `<tr><th class="sn">#</th>${columns.map((c) => `<th style="width:${((c.weight / total) * 100).toFixed(2)}%">${esc(c.label)}</th>`).join("")}</tr>`;
  const rowsHtml = (rows: IStudent[]) =>
    rows
      .map((s, i) => `<tr class="${s.isActive ? "" : "left"}"><td class="sn">${i + 1}</td>${columns.map((c) => `<td class="${[c.blank && "blank", c.nowrap && "nw"].filter(Boolean).join(" ")}">${esc(c.value(s))}</td>`).join("")}</tr>`)
      .join("");

  const today = new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  const landscape = columns.length > 8;
  const sections = groups
    .map(
      (g, gi) => `<section class="grp${opts.newPagePerClass && gi > 0 ? " brk" : ""}">
        ${gi === 0 || opts.newPagePerClass ? letterheadHtml(school) : ""}
        <div class="title">
          <h2>Student list — ${esc(g.label)}</h2>
          <div class="meta">${g.rows.length} student${g.rows.length === 1 ? "" : "s"}${gi === 0 || opts.newPagePerClass ? ` · ${esc(opts.filterLabel)} · Printed ${esc(today)}` : ""}</div>
        </div>
        <table><thead>${head}</thead><tbody>${rowsHtml(g.rows)}</tbody></table>
      </section>`
    )
    .join("");

  const scope = single ? groups[0].label : "All classes";
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Student list - ${esc(scope)} - ${sorted.length} students</title>
<style>
  @page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 9mm; }
  * { box-sizing: border-box; }
  :root { --ink: #1f4d36; }
  body { margin: 0; font: 8.6pt/1.3 "Segoe UI", Arial, sans-serif; color: #17212f; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  ${LETTERHEAD_CSS}
  .lh-logo { width: 48px; height: 48px; }
  .lh-text h1 { font-size: 15pt; }
  .grp + .grp { margin-top: 12px; }
  .brk { break-before: page; page-break-before: always; margin-top: 0 !important; }
  .title { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; margin: 7px 0 5px; }
  .title h2 { margin: 0; font-size: 12pt; color: var(--ink); }
  .meta { color: #5b6573; font-size: 8pt; text-align: right; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  th, td { border: 1px solid #b7c0cc; padding: 3px 4px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  thead th { background: #eef3ef; color: #24382c; font-size: 7.6pt; text-transform: uppercase; letter-spacing: .02em; }
  .sn { width: 24px; text-align: right; color: #5b6573; }
  td.nw { white-space: nowrap; overflow: hidden; text-overflow: clip; }
  td.blank { height: 7mm; }
  tr.left td { color: #7a8391; font-style: italic; }
</style></head><body>${sections}</body></html>`;
  return html;
};

export const printStudentList = (opts: StudentListOptions) => previewHtml(studentListDocument(opts));
