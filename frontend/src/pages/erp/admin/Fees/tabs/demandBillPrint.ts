import QRCode from "qrcode";
import type { DemandBill, DemandBillBatch } from "../../../../../store/api/fees.api";
import { esc, previewHtml, type PrintSchool } from "../../../../../components/shared/Print/printDocument";

// The school's UPI collection QR (PNB, via mSwipe). The payload is decoded exactly from the
// printed standee, so the code on the bill pays the same account as the one at the counter.
// The amount is left open: this is a static merchant QR, and some UPI apps reject a static
// merchant code with an amount added to it.
export const SCHOOL_UPI = {
  id: "9431067703m@pnb",
  payee: "RAM RAJ EDUCATIONAL DEVELOPMENT TRUST",
  payload: "upi://pay?pa=9431067703m@pnb&pn=RAM RAJ EDUCATIONAL DEVELOPMENT TRUST&mc=8398&tr=&tn=&am=&cu=INR&url=&mode=02&purpose=00",
};

const money = (v: number) => {
  const n = Number(v || 0);
  return `${n < 0 ? "− " : ""}₹${Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
};
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const httpUrl = (u?: string | null) => (u && /^https?:\/\//.test(u) ? u : null);

const billHtml = (b: DemandBill, batch: DemandBillBatch, school: PrintSchool, qr: string) => {
  const logo = httpUrl(school.logoUrl);
  const heads = b.lines.length
    ? b.lines.map((l) => `<tr><td>${esc(l.head)}</td><td class="amt">${money(l.amount)}</td></tr>`).join("")
    : `<tr><td colspan="2" class="muted">No fee for ${esc(batch.period.label)}${b.billed ? "" : " (bill not generated yet)"}</td></tr>`;
  const summary = [
    `<tr><td>${esc(batch.period.label)} fee</td><td class="amt">${money(b.currentTotal)}</td></tr>`,
    b.currentPaid > 0 ? `<tr><td>Paid this month</td><td class="amt">${money(-b.currentPaid)}</td></tr>` : "",
    `<tr><td>Back dues${b.backDuesUpTo ? ` (till ${esc(b.backDuesUpTo)})` : ""}</td><td class="amt">${b.backDues > 0 ? money(b.backDues) : "—"}</td></tr>`,
    b.lateFee > 0 ? `<tr><td>Late fine <span class="muted">(${esc(fmtDate(new Date().toISOString()))})</span></td><td class="amt">${money(b.lateFee)}</td></tr>` : "",
    b.advance > 0 ? `<tr><td>Advance adjusted</td><td class="amt">${money(-b.advance)}</td></tr>` : "",
    `<tr class="total"><td>Total payable</td><td class="amt">${money(b.totalPayable)}</td></tr>`,
  ].join("");

  return `<section class="bill">
    <header>
      ${logo ? `<img class="logo" src="${esc(logo)}" alt="">` : ""}
      <div class="school">
        <h1>${esc(school.schoolName || "School")}</h1>
        <div>${esc([school.address, school.phone && `Ph: ${school.phone}`].filter(Boolean).join(" · "))}</div>
      </div>
      <div class="title"><strong>FEE DEMAND BILL</strong><span>${esc(batch.period.label)}</span><span class="muted">Session ${esc(batch.sessionName)}</span></div>
    </header>
    <div class="info">
      <div class="wide"><small>Student</small><b>${esc(b.name)}</b></div>
      <div><small>Class</small><b>${esc(`${b.className} ${b.section}`.trim())}</b></div>
      <div><small>Roll</small><b>${esc(b.rollNo || "—")}</b></div>
      <div><small>Reg No</small><b>${esc(b.admissionNo)}</b></div>
      <div class="wide"><small>Father's name</small><b>${esc(b.fatherName || "—")}</b></div>
      <div><small>Mobile</small><b>${esc(b.mobile || "—")}</b></div>
      ${batch.showDueDate
        ? `<div><small>Due date</small><b>${esc(fmtDate(b.dueDate))}</b></div>`
        : `<div><small>Village</small><b>${esc(b.village || "—")}</b></div>`}
      <div><small>Bill No</small><b>${esc(b.invoiceNumber || "—")}</b></div>
    </div>
    <div class="body">
      <table>
        <thead><tr><th>${esc(batch.period.label)} fee</th><th class="amt">Amount</th></tr></thead>
        <tbody>${heads}</tbody>
      </table>
      <table class="summary">
        <thead><tr><th>Summary</th><th class="amt">Amount</th></tr></thead>
        <tbody>${summary}</tbody>
      </table>
      <div class="pay">
        <img class="qr" src="${qr}" alt="UPI QR code">
        <div class="scan">Scan &amp; pay · any UPI app</div>
        <div class="upi">UPI: ${esc(SCHOOL_UPI.id)}</div>
        <div class="muted">${esc(SCHOOL_UPI.payee)}</div>
      </div>
    </div>
    <footer>
      <div class="notes">
        ${batch.lateFeeNote ? `<div>${esc(batch.lateFeeNote)}</div>` : ""}
        <div>Paying by UPI? Write the student's name and Reg No <b>${esc(b.admissionNo)}</b> in the remarks and show the payment at the office.</div>
      </div>
      <div class="sign">Accountant</div>
    </footer>
  </section>`;
};

// The printable document: three bills to an A4 page, in the order given (class, then roll number).
export const demandBillsDocument = async (batch: DemandBillBatch, school: PrintSchool = {}) => {
  const qr = await QRCode.toDataURL(SCHOOL_UPI.payload, { errorCorrectionLevel: "M", margin: 1, width: 360 });
  const pages: string[] = [];
  for (let i = 0; i < batch.bills.length; i += 3) {
    pages.push(`<div class="page">${batch.bills.slice(i, i + 3).map((b) => billHtml(b, batch, school, qr)).join("")}</div>`);
  }
  const classes = [...new Set(batch.bills.map((b) => `${b.className} ${b.section}`.trim()))];
  const scope = classes.length === 1 ? classes[0] : "All classes";
  const n = batch.bills.length;
  const title = `Demand bills - ${batch.period.label} - ${scope} - ${n} bill${n === 1 ? "" : "s"}, ${pages.length} page${pages.length === 1 ? "" : "s"}`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>
      :root{color-scheme:light;--ink:#000000}
      *{box-sizing:border-box}
      body{margin:0;font:8pt Arial,Helvetica,sans-serif;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      @page{size:A4 portrait;margin:6mm}
      .page{break-after:page;page-break-after:always}
      .page:last-child{break-after:auto;page-break-after:auto}
      .bill{height:95mm;padding:3mm 3.5mm 2.5mm;display:flex;flex-direction:column;gap:1.6mm;overflow:hidden;break-inside:avoid;border-bottom:1px dashed #4a5568;position:relative}
      .bill:last-child{border-bottom:0}
      .bill:not(:last-child)::after{content:"✂";position:absolute;left:2mm;bottom:-2.3mm;font-size:8pt;color:#4a5568;background:#fff;line-height:1}
      header{display:flex;align-items:center;gap:3mm;padding-bottom:1.4mm;border-bottom:1.8px solid #000}
      .logo{width:11mm;height:11mm;object-fit:contain}
      .school{flex:1;min-width:0;font-size:7.2pt;color:#1f2937}
      .school h1{margin:0;font:700 12.5pt Georgia,"Times New Roman",serif;letter-spacing:.03em;text-transform:uppercase;color:#000}
      .title{display:flex;flex-direction:column;align-items:flex-end;text-align:right;line-height:1.25}
      .title strong{font-size:10pt;color:#000;letter-spacing:.04em}
      .title span{font-size:8pt;font-weight:700;color:#000}
      .muted{color:#374151;font-weight:400 !important}
      .info{display:grid;grid-template-columns:1.8fr 1fr .8fr 1.35fr;gap:.8mm 2.5mm}
      .info div{display:flex;gap:1.5mm;align-items:baseline;min-width:0;border-bottom:1px dotted #6b7280;padding-bottom:.4mm}
      .info small{color:#374151;font-size:6.8pt;white-space:nowrap}
      .info b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:8.2pt;color:#000}
      .body{flex:1;display:flex;gap:3mm;min-height:0}
      table{flex:1;min-width:0;border-collapse:collapse;align-self:flex-start}
      table.summary{flex:1.15}
      th,td{padding:.75mm 1.8mm;border:1px solid #6b7280;text-align:left;line-height:1.2;color:#000}
      th{background:#f3f4f6;font-size:7pt;text-transform:uppercase;letter-spacing:.03em;color:#000;font-weight:700;border-bottom:1.5px solid #000}
      .amt{text-align:right;white-space:nowrap;width:19mm}
      tr.total td{background:#eef1f4;color:#000;font-weight:800;font-size:9.6pt;border-top:2px solid #000;border-bottom:2px solid #000}
      .pay{width:33mm;display:flex;flex-direction:column;align-items:center;text-align:center;gap:.5mm;border:1.2px solid #4a5568;border-radius:2mm;padding:1.5mm 1mm;align-self:flex-start}
      .qr{width:29mm;height:29mm;image-rendering:pixelated}
      .scan{font-weight:700;font-size:6.8pt;color:#000}
      .upi{font-size:6.8pt;font-weight:700;color:#000}
      .pay .muted{font-size:5.6pt;line-height:1.15}
      footer{display:flex;align-items:flex-end;gap:4mm;font-size:6.8pt;color:#1f2937}
      .notes{flex:1;line-height:1.3}
      .sign{width:30mm;border-top:1px solid #000;text-align:center;padding-top:.6mm;color:#000;font-weight:600}
    </style></head><body>${pages.join("")}</body></html>`;
};

// Opens the bills in the on-screen preview; the office checks them, then prints from there.
export const previewDemandBills = async (batch: DemandBillBatch, school: PrintSchool = {}) => {
  if (!batch.bills.length) return false;
  previewHtml(await demandBillsDocument(batch, school));
  return true;
};
