// Monthly staff attendance register (A4 landscape): one row per person, one column per day,
// days off shaded. "Blank" prints the same sheet with empty cells — the paper register kept at
// the gate/office, filled by hand and later entered in the ERP. "Save as PDF" gives a PDF.

import { esc, LETTERHEAD_CSS, letterheadHtml, printHtml, type PrintSchool } from "./printDocument";

export interface RegisterPrintRow {
  name: string;
  code?: string | null;
  role?: string | null;
  marks: Record<string, string>; // date → P / L / A / HD / D / CL …
  totals?: { present: number; late: number; absent: number; leave: number; unpaid: number };
}

export const printStaffRegister = (opts: {
  school?: PrintSchool | null;
  monthLabel: string;
  days: Array<{ date: string; off: string | null }>;
  rows: RegisterPrintRow[];
  blank?: boolean;
  times?: { reporting: string; leaving: string };
}) => {
  const school = opts.school ?? {};
  const wd = (d: string) => "SMTWTFS"[new Date(`${d}T00:00:00Z`).getUTCDay()];
  const head = opts.days
    .map((d) => `<th class="${d.off ? "off" : ""}">${Number(d.date.slice(8))}<div class="wd">${wd(d.date)}</div></th>`)
    .join("");
  const body = opts.rows
    .map((r, i) => {
      const cells = opts.days
        .map((d) => {
          if (d.off) return `<td class="off">${opts.blank ? "" : esc(d.off.startsWith("Sun") ? "S" : "H")}</td>`;
          const m = opts.blank ? "" : r.marks[d.date] ?? "";
          return `<td class="m m-${esc(m)}">${esc(m)}</td>`;
        })
        .join("");
      const t = r.totals;
      const totals = opts.blank
        ? `<td></td><td></td><td></td><td></td>`
        : `<td>${t?.present ?? ""}</td><td>${t?.late ?? ""}</td><td>${t?.absent ?? ""}</td><td>${t?.leave ?? ""}</td>`;
      return `<tr><td class="sn">${i + 1}</td><td class="name">${esc(r.name)}${r.code || r.role ? `<div class="sub">${esc([r.code, r.role].filter(Boolean).join(" · "))}</div>` : ""}</td>${cells}${totals}</tr>`;
    })
    .join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Staff attendance register — ${esc(opts.monthLabel)}</title>
<style>
  @page { size: A4 landscape; margin: 8mm; }
  * { box-sizing: border-box; }
  :root { --ink: #23395b; }
  body { margin: 0; font: 8pt/1.25 "Segoe UI", Arial, sans-serif; color: #1b2430; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  ${LETTERHEAD_CSS}
  .lh-logo { width: 44px; height: 44px; }
  .lh-text h1 { font-size: 14pt; }
  .title { display: flex; justify-content: space-between; align-items: flex-end; margin: 6px 0; }
  .title h2 { margin: 0; font-size: 12pt; color: var(--ink); }
  .meta { color: #5d6675; font-size: 8pt; text-align: right; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { border: 1px solid #9aa3af; padding: 2px 1px; text-align: center; vertical-align: middle; }
  thead th { background: #e9edf3; color: var(--ink); font-size: 7.5pt; }
  .wd { font-weight: 400; color: #5d6675; font-size: 6.5pt; }
  th.off, td.off { background: #dfe3e9; color: #6b7480; }
  .sn { width: 22px; }
  .name { width: 120px; text-align: left; padding-left: 4px; font-size: 8pt; }
  .name .sub { color: #6b7480; font-size: 6.5pt; }
  td { height: 7.2mm; font-size: 7.5pt; }
  .tot { width: 22px; background: #f4f6f9; }
  .m-A { color: #a12525; font-weight: 700; }
  .m-L, .m-HD { color: #8a5a00; }
  .foot { display: flex; justify-content: space-between; margin-top: 10px; font-size: 7.5pt; color: #5d6675; }
  .sign { display: inline-block; text-align: center; min-width: 140px; color: #1b2430; padding-top: 22px; }
  .sign span { display: block; border-top: 1px solid #1b2430; margin-bottom: 2px; }
</style></head><body>
${letterheadHtml(school)}
<div class="title">
  <h2>Staff attendance register — ${esc(opts.monthLabel)}</h2>
  <div class="meta">${opts.times ? `Reporting ${esc(opts.times.reporting)} · Leaving ${esc(opts.times.leaving)}<br>` : ""}P present · L late · HD half day · A absent · CL/LWP leave · D on duty · S/H day off</div>
</div>
<table>
  <thead><tr><th class="sn">#</th><th class="name">Name</th>${head}<th class="tot">P</th><th class="tot">L</th><th class="tot">A</th><th class="tot">Lv</th></tr></thead>
  <tbody>${body}</tbody>
</table>
<div class="foot">
  <span>Printed on ${esc(new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }))}</span>
  <span class="sign"><span></span>Office</span>
  <span class="sign"><span></span>Principal</span>
</div>
</body></html>`;
  printHtml(html);
};
