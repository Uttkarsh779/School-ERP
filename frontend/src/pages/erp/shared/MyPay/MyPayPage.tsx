import { useState } from "react";
import { Badge, Button, Card, EmptyState, Input, PageHeader, Spinner, StatCard, Table } from "../../../../components/ui";
import type { TableColumn } from "../../../../components/ui";
import { useGetPublicWebsiteDataQuery } from "../../../../store/api/cms.api";
import { DAY_STATUS, inr, monthName, todayLocal, useGetMyPayslipsQuery, useGetMyStaffMonthQuery, type Payslip } from "../../../../store/api/staffPayroll.api";
import { printPayslips } from "../../../../components/shared/Print/payslipPrint";
import s from "../../admin/StaffAttendance/StaffAttendance.module.css";

// Every staff member: their own attendance as the office entered it, leave left this year,
// and their salary slips once the payroll for the month is final.
const MyPayPage = () => {
  const [month, setMonth] = useState(todayLocal().slice(0, 7));
  const { data, isLoading, error } = useGetMyStaffMonthQuery(month);
  const { data: slips = [], isLoading: slipsLoading } = useGetMyPayslipsQuery();
  const { data: site } = useGetPublicWebsiteDataQuery();

  const slipCols: TableColumn<Payslip>[] = [
    { key: "label", label: "Month", render: (p) => <strong>{p.label}</strong> },
    { key: "days", label: "Paid days", render: (p) => `${p.data.calc.paidDays} / ${p.data.calc.basisDays}` },
    { key: "gross", label: "Gross", render: (p) => inr(p.gross) },
    { key: "net", label: "Net pay", render: (p) => <strong>{inr(p.net)}</strong> },
    { key: "status", label: "", render: (p) => (p.withheld ? <Badge tone="danger">Withheld</Badge> : p.paidOn ? <Badge tone="success">Paid {p.paidOn}</Badge> : <Badge tone="warning">Not paid yet</Badge>) },
    {
      key: "print",
      label: "",
      render: (p) => (
        <Button size="sm" variant="outline" onClick={() => printPayslips([p], { monthLabel: p.label ?? "", school: site?.settings })}>
          Print slip
        </Button>
      ),
    },
  ];

  if (error) {
    return (
      <div className={s.page}>
        <PageHeader title="My Attendance & Pay" />
        <EmptyState title="No staff record" description="Your login isn't linked to a staff record, so there's no attendance or salary to show." />
      </div>
    );
  }

  return (
    <div className={s.page}>
      <PageHeader title="My Attendance & Pay" subtitle="As entered by the office. Talk to the office if something looks wrong." />
      <div className={s.toolbar}>
        <div style={{ width: 190 }}><Input label="Month" type="month" value={month} max={todayLocal().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
      </div>
      {isLoading || !data ? (
        <Spinner />
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "1rem" }}>
            <StatCard label="Present" value={data.summary.present + data.summary.duty} />
            <StatCard label="Late" value={data.summary.late} />
            <StatCard label="Absent / half day" value={`${data.summary.absent} / ${data.summary.halfDay}`} />
            <StatCard label="Leave" value={Object.values(data.summary.leave).reduce((t, l) => t + l.paid + l.unpaid, 0)} />
            {data.balances.map((b) => (
              <StatCard key={b.id} label={`${b.code} left this year`} value={`${b.left} of ${b.quota}`} />
            ))}
          </div>
          {(data.summary.lateToLeave > 0 || data.summary.lateUnpaid > 0) && (
            <div className={`${s.banner} ${s.bannerWarn}`}>
              Late marks this month turned into {data.summary.lateToLeave + data.summary.lateUnpaid} day(s){data.summary.lateToLeave ? ` — ${data.summary.lateToLeave} taken from leave` : ""}
              {data.summary.lateUnpaid ? ` — ${data.summary.lateUnpaid} unpaid` : ""}.
            </div>
          )}
          <Card title={`Attendance · ${monthName(month)}`}>
            <div className={s.gridWrap}>
              <table className={s.grid}>
                <thead>
                  <tr>
                    {data.days.map((d) => (
                      <th key={d.date} className={d.off ? s.offCell : ""} title={d.off ?? undefined}>
                        {Number(d.date.slice(8))}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    {data.days.map((d) => {
                      const r = d.record;
                      const code = r ? (r.status === "LEAVE" ? r.leaveType?.code ?? "LV" : DAY_STATUS[r.status].code) : "";
                      const cls = r ? (r.status === "LEAVE" ? "LV" : DAY_STATUS[r.status].code) : "";
                      return (
                        <td key={d.date} className={d.off ? s.offCell : cls ? s[`c_${cls}`] : ""} title={d.off ?? (r ? `${DAY_STATUS[r.status].label}${r.inTime ? ` · in ${r.inTime}` : ""}${r.outTime ? ` · out ${r.outTime}` : ""}${r.note ? ` · ${r.note}` : ""}` : "Not marked")}>
                          {d.off ? "" : code}
                        </td>
                      );
                    })}
                  </tr>
                </tbody>
              </table>
            </div>
            <div className={s.legend} style={{ marginTop: "0.6rem" }}>
              {Object.values(DAY_STATUS).map((v) => (
                <span key={v.code}>
                  <strong>{v.code}</strong> {v.label}
                </span>
              ))}
              <span>Grey = day off</span>
            </div>
          </Card>
        </>
      )}
      <Card title="Salary slips" subtitle="Shown once the month's payroll is final.">
        {slipsLoading ? <Spinner /> : <Table columns={slipCols} data={slips} keyField="id" emptyMessage="No salary slips yet." />}
      </Card>
    </div>
  );
};

export default MyPayPage;
