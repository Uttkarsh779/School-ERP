// Printed daily transport sheet (A4): who came by which vehicle, trip and village, and the list
// of transport students absent / on leave. Always opens the preview first.

import { esc, LETTERHEAD_CSS, letterheadHtml, previewHtml, type PrintSchool } from "./printDocument";
import type { DailyTransport } from "../../../store/api/transport.api";

const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const STATUS: Record<string, string> = { ABSENT: "Absent", LEAVE: "Leave", NOT_MARKED: "Not marked" };

export const printDailyTransport = (data: DailyTransport, opts: { school?: PrintSchool; filterLabel: string }) => {
  const school = opts.school ?? {};
  const vehicleName = (v: DailyTransport["vehicles"][number]) => (v.id ? `${v.vehicleType ? `${v.vehicleType} · ` : ""}${v.vehicleNo}` : "No vehicle set");

  const summaryRows = data.vehicles
    .map((v) => {
      const trips = v.trips
        .map(
          (t) => `<tr class="trip"><td></td><td>${esc(t.tripNo ? `Trip ${t.tripNo} · ` : "")}${esc(t.routeName)}${t.startTime ? ` <span class="mut">${esc(t.startTime)}</span>` : ""}${t.overCapacityToday ? ' <b class="warn">over seats</b>' : ""}</td>
            <td>${esc(t.villages.map((x) => `${x.name} ${x.tally.came}/${x.tally.students}`).join(", "))}</td>
            <td class="n">${t.tally.students}</td><td class="n">${t.tally.came}</td><td class="n">${t.tally.absent + t.tally.leave}</td><td class="n">${t.tally.notMarked}</td></tr>`
        )
        .join("");
      return `<tr class="veh"><td colspan="3"><b>${esc(vehicleName(v))}</b>${v.capacity ? ` <span class="mut">${v.capacity} seats</span>` : ""}${v.driverName ? ` <span class="mut">· ${esc(v.driverName)}${v.driverContact ? ` ${esc(v.driverContact)}` : ""}</span>` : ""}</td>
        <td class="n">${v.tally.students}</td><td class="n">${v.tally.came}</td><td class="n">${v.tally.absent + v.tally.leave}</td><td class="n">${v.tally.notMarked}</td></tr>${trips}`;
    })
    .join("");

  const absentRows = data.absentees
    .map(
      (a, i) => `<tr><td class="n">${i + 1}</td><td>${esc(a.name)}</td><td class="nw">${esc(`${a.className} ${a.section}`)}</td><td class="nw">${esc(a.rollNo)}</td>
        <td>${esc(a.villageName)}</td><td class="nw">${esc(a.routeName ?? "—")}</td><td class="nw">${esc(a.vehicleNo ?? "—")}</td><td class="nw">${esc(STATUS[a.status] ?? a.status)}</td><td class="nw">${esc(a.phone ?? "")}</td></tr>`
    )
    .join("");

  const t = data.total;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Transport - ${esc(data.date)}</title>
<style>
  @page { size: A4 portrait; margin: 9mm; }
  * { box-sizing: border-box; }
  :root { --ink: #1f4d36; }
  body { margin: 0; font: 8.6pt/1.3 "Segoe UI", Arial, sans-serif; color: #17212f; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  ${LETTERHEAD_CSS}
  .lh-logo { width: 48px; height: 48px; }
  .lh-text h1 { font-size: 15pt; }
  h2 { margin: 8px 0 3px; font-size: 12pt; color: var(--ink); }
  .meta { color: #5b6573; font-size: 8pt; margin-bottom: 6px; }
  .tot { display: flex; gap: 14px; flex-wrap: wrap; margin: 4px 0 8px; font-size: 9pt; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  th, td { border: 1px solid #b7c0cc; padding: 3px 4px; text-align: left; vertical-align: top; }
  thead th { background: #eef3ef; color: #24382c; font-size: 7.6pt; text-transform: uppercase; }
  tr.veh td { background: #f5f8f6; }
  .n { text-align: right; white-space: nowrap; width: 9%; }
  .nw { white-space: nowrap; }
  .mut { color: #5b6573; font-weight: normal; }
  .warn { color: #b42318; }
</style></head><body>
${letterheadHtml(school)}
<h2>Transport attendance — ${esc(dayLabel(data.date))}</h2>
<div class="meta">${esc(opts.filterLabel)} · Attendance taken in ${data.attendance.classesMarked} of ${data.attendance.classesWithTransport} classes · Printed ${esc(new Date().toLocaleString("en-IN"))}</div>
<div class="tot"><span>Transport students: <b>${t.students}</b></span><span>Came: <b>${t.came}</b>${t.late ? ` (${t.late} late)` : ""}</span><span>Absent: <b>${t.absent}</b></span><span>Leave: <b>${t.leave}</b></span><span>Not marked: <b>${t.notMarked}</b></span></div>
<table><thead><tr><th style="width:24%">Vehicle / trip</th><th style="width:16%"></th><th>Villages (came / students)</th><th class="n">Students</th><th class="n">Came</th><th class="n">Absent / leave</th><th class="n">Not marked</th></tr></thead><tbody>${summaryRows}</tbody></table>
${
  data.absentees.length
    ? `<h2>Transport students not in school (${data.absentees.length})</h2>
<table><thead><tr><th class="n">#</th><th>Name</th><th>Class</th><th>Roll</th><th>Village</th><th>Route</th><th>Vehicle</th><th>Status</th><th>Mobile</th></tr></thead><tbody>${absentRows}</tbody></table>`
    : ""
}
</body></html>`;
  previewHtml(html);
};
