import { classLabel, fmtDate, MONTH_NAMES } from "../feeUtils";
import { esc, LETTERHEAD_CSS, letterheadHtml, printHtml, type PrintSchool } from "../../../../../components/shared/Print/printDocument";

const money = (value: number) =>
  `₹${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const periodCode = (month: number, year: number) => `${MONTH_NAMES[month - 1].slice(0, 3).toUpperCase()}_${year}`;

export const printFeeBills = (
  invoices: IInvoice[],
  period: { month: number; year: number },
  sessionName: string,
  school?: PrintSchool
) => {
  const expectedPeriod = periodCode(period.month, period.year);
  const printable = invoices.filter(
    (invoice) =>
      invoice.collectionPeriodCode === expectedPeriod &&
      !["CANCELLED", "VOID", "DRAFT"].includes(invoice.status)
  );
  if (!printable.length) return false;

  const documents = printable
    .map((invoice) => {
      const student = invoice.student;
      const balance = Math.max(0, Number(invoice.totalAmount) - Number(invoice.paidAmount || 0));
      const rows = (invoice.items ?? [])
        .map(
          (item, index) => `<tr>
            <td class="sno">${index + 1}</td>
            <td>${esc(item.description)}</td>
            <td class="amount">${money(item.amount)}</td>
          </tr>`
        )
        .join("");

      return `<section class="slip">
        ${letterheadHtml(school ?? {})}
        <div class="heading"><strong>MONTHLY FEE SLIP</strong><span>${esc(MONTH_NAMES[period.month - 1])} ${period.year} · Session ${esc(sessionName)}</span></div>
        <div class="bill-info">
          <div><small>Bill No.</small><strong>${esc(invoice.invoiceNumber)}</strong></div>
          <div><small>Issue date</small><strong>${esc(fmtDate(invoice.issueDate))}</strong></div>
          <div><small>Due date</small><strong>${esc(fmtDate(invoice.dueDate))}</strong></div>
        </div>
        <table class="student">
          <tbody>
            <tr><th>Student</th><td>${esc(student?.name || "—")}</td><th>Admission No.</th><td>${esc(student?.admissionNo || "—")}</td></tr>
            <tr><th>Class</th><td>${esc(classLabel(student?.classSection))}</td><th>Roll No.</th><td>${esc(student?.rollNo || "—")}</td></tr>
            <tr><th>Father's name</th><td>${esc(student?.fatherName || "—")}</td><th>Contact</th><td>${esc(student?.fatherContact || student?.contactNumber || "—")}</td></tr>
          </tbody>
        </table>
        <table class="items">
          <thead><tr><th class="sno">No.</th><th>Fee particulars</th><th class="amount">Amount</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="3">Fee details unavailable</td></tr>'}</tbody>
        </table>
        <div class="totals">
          <div><span>Total fee</span><strong>${money(invoice.totalAmount)}</strong></div>
          <div><span>Paid</span><strong>${money(invoice.paidAmount)}</strong></div>
          <div class="balance"><span>Balance due</span><strong>${money(balance)}</strong></div>
        </div>
        <p class="note">Please pay the balance by the due date. This is a computer-generated fee slip.</p>
        <div class="signature">Parent / Guardian signature</div>
      </section>`;
    })
    .join("");

  const title = `Fee slips - ${MONTH_NAMES[period.month - 1]} ${period.year}`;
  printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>
      :root{--ink:#172554;color-scheme:light}
      *{box-sizing:border-box}
      body{font:10pt Arial,sans-serif;color:#17212f}
      .slip{break-after:page;page-break-after:always}
      .slip:last-child{break-after:auto;page-break-after:auto}
      .heading{display:flex;justify-content:space-between;align-items:center;margin:14px 0 10px;padding:8px 10px;background:#eef2ff;color:#172554}
      .heading strong{font-size:14pt}
      .bill-info{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px}
      .bill-info div{border:1px solid #d5dbe5;padding:7px 9px}
      small{display:block;color:#596579;font-size:8pt;margin-bottom:3px}
      .bill-info strong{font-size:9pt}
      table{width:100%;border-collapse:collapse}
      th,td{border:1px solid #d5dbe5;padding:7px 8px;text-align:left}
      th{background:#f4f6f9;font-size:8pt}
      .student{margin-bottom:12px}
      .student th{width:16%}
      .student td{width:34%}
      .items .sno{width:8%;text-align:center}
      .amount{text-align:right;white-space:nowrap}
      .totals{width:52%;margin:12px 0 0 auto}
      .totals div{display:flex;justify-content:space-between;padding:5px 8px;border-bottom:1px solid #e1e5eb}
      .totals .balance{font-size:12pt;font-weight:bold;color:#172554;border:0}
      .note{margin-top:22px;color:#596579;font-size:8pt}
      .signature{margin:34px 0 0 auto;padding-top:5px;width:210px;border-top:1px solid #5b6472;text-align:center;font-size:8pt}
      ${LETTERHEAD_CSS}
      @page{size:A4 portrait;margin:13mm}
      @media print{.slip{break-inside:avoid}}
    </style></head><body>${documents}</body></html>`);
  return true;
};
