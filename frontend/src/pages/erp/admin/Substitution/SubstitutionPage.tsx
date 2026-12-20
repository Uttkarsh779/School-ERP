import { useState } from "react";
import { toast } from "react-toastify";
import { Badge, Button, Card, EmptyState, Input, PageHeader, Spinner, Table } from "../../../../components/ui";
import type { TableColumn } from "../../../../components/ui";
import { useGetPublicWebsiteDataQuery } from "../../../../store/api/cms.api";
import {
  errorText,
  monthName,
  todayLocal,
  useAssignSubMutation,
  useGetSubDayQuery,
  useGetSubReportQuery,
  type SubPeriod,
  type SubReport,
} from "../../../../store/api/staffPayroll.api";
import { printSubstitutions } from "../../../../components/shared/Print/substitutionPrint";
import FilterBar from "../../../../components/shared/Filters/FilterBar";
import { matchText } from "../../../../components/shared/Filters/filterUtils";
import tabStyles from "../Attendance/AdminAttendancePage.module.css";
import s from "../StaffAttendance/StaffAttendance.module.css";

// Daily substitution (arrangement): teachers away today (from the staff register and approved
// leave), each of their periods, and who covers it. Free teachers are listed best first:
// teaches that class, teaches that subject, has covered least this month. Record only.

const shiftDay = (iso: string, by: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
};

const PeriodRow = ({ date, p }: { date: string; p: SubPeriod }) => {
  const [assign, { isLoading }] = useAssignSubMutation();
  const pick = async (value: string) => {
    try {
      await assign({ date, slotId: p.slotId, substituteStaffId: value ? Number(value) : null }).unwrap();
      toast.success(value ? "Cover saved — the teacher is notified" : "Cover removed");
    } catch (e) {
      toast.error(errorText(e, "Couldn't save"));
    }
  };
  const options = p.free;
  const current = p.substitute && !options.some((o) => o.staffId === p.substitute!.staffId) ? [{ staffId: p.substitute.staffId, name: p.substitute.name, sameClass: false, sameSubject: false, coveredThisMonth: 0, periodsToday: 0 }] : [];
  return (
    <div className={s.row} style={{ gridTemplateColumns: "70px minmax(140px, 1fr) minmax(220px, 1.4fr)" }}>
      <div>
        <strong>P{p.periodNumber}</strong>
      </div>
      <div className={s.who}>
        <strong>{p.className}</strong>
        <span className={s.muted}>
          {p.subject ?? "No subject"}
          {p.room ? ` · Room ${p.room}` : ""}
        </span>
      </div>
      <div className={s.extras}>
        <select aria-label={`Cover for period ${p.periodNumber}`} value={p.substitute?.staffId ?? ""} disabled={isLoading} onChange={(e) => pick(e.target.value)} style={{ minWidth: 240 }}>
          <option value="">{options.length ? "Choose who covers…" : "No one is free this period"}</option>
          {[...current, ...options].map((o) => (
            <option key={o.staffId} value={o.staffId}>
              {o.name}
              {o.sameClass ? " · teaches this class" : o.sameSubject ? " · same subject" : ""} · covered {o.coveredThisMonth} this month · {o.periodsToday} periods today
            </option>
          ))}
        </select>
        {p.substitute ? <Badge tone="success">Arranged</Badge> : <Badge tone="warning">Needs cover</Badge>}
      </div>
    </div>
  );
};

const DayView = ({ date, setDate }: { date: string; setDate: (d: string) => void }) => {
  const [extra, setExtra] = useState<number[]>([]);
  const { data, isLoading, isFetching } = useGetSubDayQuery({ date, extra });
  const { data: site } = useGetPublicWebsiteDataQuery();
  const [adding, setAdding] = useState("");
  const [q, setQ] = useState("");
  const [need, setNeed] = useState("");
  const away = (data?.away ?? [])
    .map((a) => {
      const nameHit = matchText(q, a.name);
      const periods = a.periods.filter(
        (p) => (nameHit || matchText(q, p.className, p.subject, p.substitute?.name)) && (!need || (need === "NEEDS" ? !p.substitute : !!p.substitute))
      );
      return { ...a, periods };
    })
    .filter((a) => a.periods.length > 0 || (!need && matchText(q, a.name)));
  const allPeriods = data?.away.reduce((t, a) => t + a.periods.length, 0) ?? 0;
  const shownPeriods = away.reduce((t, a) => t + a.periods.length, 0);
  const pending = data?.away.reduce((t, a) => t + a.periods.filter((p) => !p.substitute).length, 0) ?? 0;
  const total = data?.away.reduce((t, a) => t + a.periods.length, 0) ?? 0;
  const dateLabel = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <>
      <div className={s.toolbar}>
        <div className={s.toolbarGroup}>
          <Button variant="outline" size="sm" onClick={() => setDate(shiftDay(date, -1))}>
            ← Previous
          </Button>
          <div style={{ width: 190 }}><Input label="Date" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>
          <Button variant="outline" size="sm" onClick={() => setDate(shiftDay(date, 1))}>
            Next →
          </Button>
          {date !== todayLocal() && (
            <Button variant="ghost" size="sm" onClick={() => setDate(todayLocal())}>
              Today
            </Button>
          )}
        </div>
        <div className={s.toolbarGroup}>
          {data && data.canAdd.length > 0 && (
            <>
              <select aria-label="Add a teacher who is away" value={adding} onChange={(e) => setAdding(e.target.value)} style={{ height: "2.3rem", borderRadius: 6, border: "1px solid var(--erp-border)", padding: "0 0.5rem" }}>
                <option value="">Also away (half day, meeting …)</option>
                {data.canAdd.map((t) => (
                  <option key={t.staffId} value={t.staffId}>
                    {t.name}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="outline"
                disabled={!adding}
                onClick={() => {
                  setExtra([...extra, Number(adding)]);
                  setAdding("");
                }}
              >
                Add
              </Button>
            </>
          )}
          <Button
            size="sm"
            disabled={!data || !total}
            onClick={() =>
              data &&
              printSubstitutions({
                school: site?.settings,
                dateLabel,
                rows: data.away.flatMap((a) => a.periods.map((p) => ({ period: p.periodNumber, className: p.className, subject: p.subject, absent: a.name, reason: a.reason, substitute: p.substitute?.name ?? null }))),
              })
            }
          >
            Print arrangement
          </Button>
        </div>
      </div>

      {data?.off && <div className={`${s.banner} ${s.bannerInfo}`}>{dateLabel} is a day off ({data.off}).</div>}

      <Card
        title={`Arrangement · ${dateLabel}`}
        subtitle={data && !data.off ? (total ? `${data.away.length} teacher(s) away · ${total} period(s) · ${pending} still need cover` : "Nobody with classes is marked away. Mark absences in Staff Attendance, or add someone above.") : undefined}
      >
        {!!data?.away.length && (
          <div style={{ marginBottom: "0.9rem" }}>
            <FilterBar
              search={q}
              onSearch={setQ}
              placeholder="Teacher, class or subject"
              shown={shownPeriods}
              total={allPeriods}
              filters={[
                {
                  key: "need",
                  label: "Periods",
                  value: need,
                  onChange: setNeed,
                  options: [
                    { label: "All periods", value: "" },
                    { label: "Still need cover", value: "NEEDS" },
                    { label: "Arranged", value: "DONE" },
                  ],
                },
              ]}
            />
          </div>
        )}
        {isLoading || isFetching ? (
          <Spinner />
        ) : !data || data.away.length === 0 ? (
          <EmptyState title="No cover needed" description="Teachers marked Absent, Leave or On duty in Staff Attendance (or with approved leave) appear here with their periods." />
        ) : away.length === 0 ? (
          <EmptyState title="Nothing matches" description="Change the search or filter." />
        ) : (
          <div style={{ display: "grid", gap: "1.25rem" }}>
            {away.map((a) => (
              <div key={a.staffId}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                  <h3 style={{ margin: 0, fontSize: "1rem" }}>
                    {a.name} <Badge tone="danger">{a.reason}</Badge>
                  </h3>
                  {extra.includes(a.staffId) && (
                    <Button size="sm" variant="ghost" onClick={() => setExtra(extra.filter((x) => x !== a.staffId))}>
                      Remove from list
                    </Button>
                  )}
                </div>
                {a.periods.length === 0 ? (
                  <p className={s.muted}>No periods on this day.</p>
                ) : (
                  <div className={s.rows}>
                    {a.periods.map((p) => (
                      <PeriodRow key={p.slotId} date={date} p={p} />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
};

const ReportView = () => {
  const [month, setMonth] = useState(todayLocal().slice(0, 7));
  const { data, isLoading } = useGetSubReportQuery(month);
  const [q, setQ] = useState("");
  const rows = (data?.teachers ?? []).filter((r) => matchText(q, r.name));
  const columns: TableColumn<SubReport["teachers"][number]>[] = [
    { key: "name", label: "Teacher", render: (r) => <strong>{r.name}</strong> },
    { key: "covered", label: "Periods covered for others" },
    { key: "coveredFor", label: "Their periods covered by others" },
  ];
  return (
    <Card
      title={`Substitution count · ${monthName(month)}`}
      subtitle={data ? `${data.total} period(s) covered this month. Record only — used to share cover fairly.` : undefined}
      action={<Input aria-label="Month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />}
    >
      {isLoading || !data ? (
        <Spinner />
      ) : (
        <>
          {data.teachers.length > 0 && (
            <div style={{ marginBottom: "0.9rem" }}>
              <FilterBar search={q} onSearch={setQ} placeholder="Search teacher" shown={rows.length} total={data.teachers.length} />
            </div>
          )}
          <Table columns={columns} data={rows} keyField="staffId" emptyMessage={data.teachers.length ? "No one matches." : "No substitutions this month."} />
        </>
      )}
    </Card>
  );
};

const SubstitutionPage = () => {
  const [tab, setTab] = useState<"day" | "report">("day");
  const [date, setDate] = useState(todayLocal());
  return (
    <div className={s.page}>
      <PageHeader title="Daily Substitution" subtitle="Cover for teachers who are away — the substitute gets a notification" />
      <div className={tabStyles.tabs} role="tablist">
        <button type="button" role="tab" aria-selected={tab === "day"} className={[tabStyles.tab, tab === "day" ? tabStyles.tabActive : ""].join(" ")} onClick={() => setTab("day")}>
          Arrangement
        </button>
        <button type="button" role="tab" aria-selected={tab === "report"} className={[tabStyles.tab, tab === "report" ? tabStyles.tabActive : ""].join(" ")} onClick={() => setTab("report")}>
          Monthly count
        </button>
      </div>
      {tab === "day" ? <DayView date={date} setDate={setDate} /> : <ReportView />}
    </div>
  );
};

export default SubstitutionPage;
