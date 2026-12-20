// Daily arrangement (substitution) sheet for the staff-room notice board: one row per period
// to cover, with the absent teacher, class, subject and who takes it. A4 portrait.

import { esc, LETTERHEAD_CSS, letterheadHtml, printHtml, type PrintSchool } from "./printDocument";

export interface SubPrintRow {
  period: number;
  className: string;
  subject: string | null;
  absent: string;
  reason: string;
  substitute: string | null;
}

export const printSubstitutions = (opts: { school?: PrintSchool | null; dateLabel: string; rows: SubPrintRow[] }) => {
  const rows = [...opts.rows].sort((a, b) => a.period - b.period || a.className.localeCompare(b.className));
  const body = rows
    .map(
      (r) =>
        `<tr><td class="p">${r.period}</td><td>${esc(r.className)}</td><td>${esc(r.subject ?? "—")}</td><td>${esc(r.absent)}<div class="sub">${esc(r.reason)}</div></td><td class="${r.substitute ? "who" : "none"}">${esc(r.substitute ?? "Not arranged")}</td><td class="sig"></td></tr>`
    )
    .join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Arrangement — ${esc(opts.dateLabel)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm 10mm; }
  * { box-sizing: border-box; }
  :root { --ink: #23395b; }
  body { margin: 0; font: 9.5pt/1.35 "Segoe UI", Arial, sans-serif; color: #1b2430; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  ${LETTERHEAD_CSS}
  h2 { margin: 12px 0 8px; font-size: 14pt; color: var(--ink); text-align: center; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #9aa3af; padding: 6px 7px; text-align: left; vertical-align: middle; }
  thead th { background: var(--ink); color: #fff; font-size: 9pt; }
  .p { width: 48px; text-align: center; font-weight: 700; }
  .sub { color: #6b7480; font-size: 8pt; }
  .who { font-weight: 700; }
  .none { color: #a12525; }
  .sig { width: 90px; }
  .foot { display: flex; justify-content: space-between; margin-top: 28px; font-size: 8.5pt; color: #5d6675; }
  .sign { display: inline-block; text-align: center; min-width: 150px; color: #1b2430; }
  .sign span { display: block; border-top: 1px solid #1b2430; margin-bottom: 3px; }
</style></head><body>
${letterheadHtml(opts.school ?? {})}
<h2>Arrangement (substitution) — ${esc(opts.dateLabel)}</h2>
<table>
  <thead><tr><th class="p">Period</th><th>Class</th><th>Subject</th><th>Teacher away</th><th>Taken by</th><th class="sig">Signature</th></tr></thead>
  <tbody>${body || '<tr><td colspan="6" style="text-align:center;color:#6b7480">No periods to cover.</td></tr>'}</tbody>
</table>
<div class="foot">
  <span>Printed ${esc(new Date().toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }))}</span>
  <span class="sign"><span></span>Principal</span>
</div>
</body></html>`;
  printHtml(html);
};
