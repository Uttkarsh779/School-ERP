// Salary slips (A4 portrait, two per page): letterhead, person, attendance summary, earnings
// and deductions side by side, held / released amounts, net pay in figures and words.
// "Save as PDF" in the print dialog gives a PDF.

import { esc, LETTERHEAD_CSS, letterheadHtml, printHtml, type PrintSchool } from "./printDocument";
import type { Payslip } from "../../../store/api/staffPayroll.api";

const money = (n: number) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const twoDigits = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`);
const threeDigits = (n: number) => `${n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? " " : ""}` : ""}${n % 100 ? twoDigits(n % 100) : ""}`;
// Indian system: crore, lakh, thousand.
export const rupeesInWords = (amount: number) => {
  let n = Math.round(amount);
  if (n === 0) return "Zero Rupees Only";
  const parts: string[] = [];
  const crore = Math.floor(n / 1_00_00_000);
  n %= 1_00_00_000;
  const lakh = Math.floor(n / 1_00_000);
  n %= 1_00_000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${threeDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (n) parts.push(threeDigits(n));
  return `${parts.join(" ")} Rupees Only`;
};

const CATEGORY: Record<string, string> = {
  TEACHER: "Teacher",
  PRINCIPAL: "Principal",
  VICE_PRINCIPAL: "Vice Principal",
  ACADEMIC_HEAD: "Academic Head",
  COORDINATOR: "Coordinator",
  OFFICE_STAFF: "Office staff",
  ADMIN_STAFF: "Admin staff",
  ACCOUNTANT: "Accountant",
  DRIVER: "Driver",
  GUARD: "Guard",
  SECURITY_STAFF: "Security",
  CLEANING_STAFF: "Cleaning staff",
  HOUSEKEEPING_STAFF: "Housekeeping",
  SUPPORT_STAFF: "Support staff",
  OTHER: "Staff",
};

const slip = (p: Payslip, monthLabel: string, school: PrintSchool) => {
  const c = p.data.calc;
  const a = p.data.attendance;
  const plus = [...c.earnings.map((l) => ({ ...l })), ...c.additions, ...c.releases];
  const minus = [...c.deductions, ...c.holds];
  const rows = Math.max(plus.length, minus.length, 3);
  const lines = Array.from({ length: rows }, (_, i) => {
    const e = plus[i];
    const d = minus[i];
    return `<tr><td>${e ? esc(e.label) : ""}</td><td class="r">${e ? money(e.amount) : ""}</td><td>${d ? esc(d.label) : ""}</td><td class="r">${d ? money(d.amount) : ""}</td></tr>`;
  }).join("");
  const totalPlus = plus.reduce((s, l) => s + l.amount, 0);
  const totalMinus = minus.reduce((s, l) => s + l.amount, 0);
  const leave = Object.entries(a.leave ?? {})
    .map(([code, l]) => `${esc(code)} ${l.paid + l.unpaid}${l.unpaid ? ` (${l.unpaid} unpaid)` : ""}`)
    .join(", ");
  const balance = (p.data.leaveBalance ?? []).map((b) => `${esc(b.code)} ${b.left} of ${b.quota} left`).join(" · ");
  const paid = p.paidOn
    ? `Paid on ${esc(new Date(`${p.paidOn}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }))} · ${esc((p.paymentMode ?? "").replace("_", " ").toLowerCase())}${p.paymentRef ? ` · Ref ${esc(p.paymentRef)}` : ""}`
    : "";
  return `<section class="slip">
    ${letterheadHtml(school)}
    <h2>Salary slip — ${esc(monthLabel)}</h2>
    <table class="who">
      <tr><th>Name</th><td>${esc(p.data.staff.name)}</td><th>Employee code</th><td>${esc(p.data.staff.employeeCode ?? "—")}</td></tr>
      <tr><th>Designation</th><td>${esc(CATEGORY[p.data.staff.category] ?? p.data.staff.category)}</td><th>Bank account</th><td>${p.data.staff.bankAccountLast4 ? `${esc(p.data.staff.bankName ?? "")} ····${esc(p.data.staff.bankAccountLast4)}` : "—"}</td></tr>
      <tr><th>Days in month</th><td>${a.days} (working ${a.workingDays})</td><th>Paid days</th><td>${c.paidDays} of ${c.basisDays}${c.lopDays ? ` · unpaid ${c.lopDays}` : ""}</td></tr>
      <tr><th>Attendance</th><td colspan="3">Present ${a.present + a.duty} · Late ${a.late}${a.lateToLeave ? ` (${a.lateToLeave} day taken as leave)` : ""}${a.lateUnpaid ? ` (${a.lateUnpaid} unpaid day)` : ""} · Half day ${a.halfDay} · Absent ${a.absent}${leave ? ` · Leave ${leave}` : ""}</td></tr>
      ${balance ? `<tr><th>Leave balance</th><td colspan="3">${balance}</td></tr>` : ""}
    </table>
    <table class="lines">
      <thead><tr><th>Earnings</th><th class="r">₹</th><th>Deductions</th><th class="r">₹</th></tr></thead>
      <tbody>${lines}</tbody>
      <tfoot><tr><th>Total</th><th class="r">${money(totalPlus)}</th><th>Total</th><th class="r">${money(totalMinus)}</th></tr></tfoot>
    </table>
    <div class="net">
      <div><span>Net pay</span><b>₹ ${money(p.net)}</b></div>
      <div class="words">${esc(rupeesInWords(p.net))}</div>
      ${p.withheld ? `<div class="held">Salary withheld${p.withheldReason ? `: ${esc(p.withheldReason)}` : ""}</div>` : ""}
      ${paid ? `<div class="paid">${paid}</div>` : ""}
    </div>
    <div class="foot">
      <span class="note">Computer-generated slip.</span>
      <span class="sign"><span></span>Employee</span>
      <span class="sign"><span></span>Authorised signatory</span>
    </div>
  </section>`;
};

export const printPayslips = (slips: Payslip[], opts: { monthLabel: string; school?: PrintSchool | null }) => {
  if (!slips.length) return;
  const school = opts.school ?? {};
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(slips.length === 1 ? `Salary slip — ${slips[0].name} — ${opts.monthLabel}` : `Salary slips — ${opts.monthLabel}`)}</title>
<style>
  @page { size: A4 portrait; margin: 8mm 10mm; }
  * { box-sizing: border-box; }
  :root { --ink: #23395b; }
  body { margin: 0; font: 8.6pt/1.3 "Segoe UI", Arial, sans-serif; color: #1b2430; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  ${LETTERHEAD_CSS}
  .lh-logo { width: 46px; height: 46px; }
  .lh-text h1 { font-size: 14pt; }
  .slip { height: 136mm; padding-bottom: 4mm; border-bottom: 1px dashed #9aa3af; margin-bottom: 4mm; break-inside: avoid; page-break-inside: avoid; display: flex; flex-direction: column; }
  .slip:nth-child(2n) { border-bottom: 0; break-after: page; page-break-after: always; }
  .slip:last-child { break-after: auto; page-break-after: auto; }
  h2 { margin: 5px 0; text-align: center; font-size: 11pt; color: var(--ink); letter-spacing: .03em; text-transform: uppercase; }
  table { width: 100%; border-collapse: collapse; }
  .who th, .who td { border: 1px solid #c3c9d1; padding: 2.5px 5px; text-align: left; font-size: 8.2pt; }
  .who th { background: #eef1f5; width: 17%; font-weight: 600; color: #3a4452; }
  .lines { margin-top: 5px; }
  .lines th, .lines td { border: 1px solid #c3c9d1; padding: 2.5px 5px; font-size: 8.2pt; }
  .lines thead th { background: var(--ink); color: #fff; text-align: left; }
  .lines tfoot th { background: #eef1f5; text-align: left; }
  .r { text-align: right !important; width: 16%; }
  .net { margin-top: 6px; padding: 5px 8px; border: 1.5px solid var(--ink); }
  .net > div:first-child { display: flex; justify-content: space-between; font-size: 11pt; }
  .net b { color: var(--ink); }
  .words { font-style: italic; color: #4a5361; }
  .held { color: #a12525; font-weight: 600; }
  .paid { color: #17683f; }
  .foot { margin-top: auto; display: flex; justify-content: space-between; align-items: flex-end; font-size: 7.8pt; color: #5d6675; }
  .sign { display: inline-block; text-align: center; min-width: 120px; color: #1b2430; padding-top: 18px; }
  .sign span { display: block; border-top: 1px solid #1b2430; margin-bottom: 2px; }
</style></head><body>
${slips.map((p) => slip(p, opts.monthLabel, school)).join("")}
</body></html>`;
  printHtml(html);
};
