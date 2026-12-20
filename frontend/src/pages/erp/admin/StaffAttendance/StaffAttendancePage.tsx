import { useEffect, useMemo, useState } from "react";
import { toast } from "react-toastify";
import { Badge, Button, Card, EmptyState, Input, PageHeader, Spinner } from "../../../../components/ui";
import { useGetPublicWebsiteDataQuery } from "../../../../store/api/cms.api";
import {
  CATEGORY_LABEL,
  DAY_STATUS,
  STATUS_ORDER,
  errorText,
  monthName,
  shortDate,
  todayLocal,
  useGetPayrollSettingsQuery,
  useGetStaffDayQuery,
  useGetStaffLeaveTypesQuery,
  useGetStaffMonthQuery,
  useSaveStaffDayMutation,
  type DayEntry,
  type DayStatus,
} from "../../../../store/api/staffPayroll.api";
import { useCan } from "../../../../store/permissions";
import { printStaffRegister } from "../../../../components/shared/Print/staffRegisterPrint";
import FilterBar from "../../../../components/shared/Filters/FilterBar";
import { categoryOptions, matchText } from "../../../../components/shared/Filters/filterUtils";
import tabStyles from "../Attendance/AdminAttendancePage.module.css";
import s from "./StaffAttendance.module.css";

// Staff attendance, entered by the office from the paper register. Daily register (one row
// per person) and the month at a glance (printable, also as a blank sheet for the paper register).

const shiftDay = (iso: string, by: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
};

type Draft = Omit<DayEntry, "staffId">;

const DailyRegister = ({ date, setDate }: { date: string; setDate: (d: string) => void }) => {
  const { data, isLoading, isFetching } = useGetStaffDayQuery(date);
  const { data: types = [] } = useGetStaffLeaveTypesQuery();
  const [save, { isLoading: saving }] = useSaveStaffDayMutation();
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const today = todayLocal();

  // Start from what's saved whenever the day (or saved data) changes.
  useEffect(() => setDrafts({}), [date, data]);

  const current = (id: number): Draft => {
    if (drafts[id]) return drafts[id];
    const r = data?.staff.find((x) => x.id === id)?.record;
    return r ? { status: r.status, leaveTypeId: r.leaveTypeId, inTime: r.inTime, outTime: r.outTime, lateFine: r.lateFine, note: r.note } : { status: null };
  };
  const edit = (id: number, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [id]: { ...current(id), ...patch } }));
  const dirtyIds = Object.keys(drafts).map(Number);
  const locked = !!data?.locked;
  const future = date > today;

  const all = data?.staff ?? [];
  const shown = all.filter((st) => {
    if (!matchText(q, st.name, st.employeeCode)) return false;
    if (cat && st.category !== cat) return false;
    if (!statusFilter) return true;
    if (statusFilter === "CHANGED") return !!drafts[st.id];
    if (statusFilter === "APPROVED_LEAVE") return !!st.approvedLeave;
    const now = current(st.id).status;
    return statusFilter === "UNMARKED" ? !now : now === statusFilter;
  });
  const filtered = shown.length !== all.length;

  // With a filter on, only the people shown are marked.
  const markAllPresent = () => {
    if (!data) return;
    const next = { ...drafts };
    for (const st of shown) {
      const c = current(st.id);
      if (!c.status && !st.approvedLeave) next[st.id] = { ...c, status: "PRESENT" };
    }
    setDrafts(next);
  };

  const submit = async () => {
    if (!dirtyIds.length) return;
    const entries: DayEntry[] = dirtyIds.map((id) => {
      const d = drafts[id];
      return {
        staffId: id,
        status: d.status,
        leaveTypeId: d.status === "LEAVE" ? d.leaveTypeId ?? null : null,
        inTime: d.inTime || null,
        outTime: d.outTime || null,
        lateFine: d.status === "LATE" ? !!d.lateFine : false,
        note: d.note || null,
      };
    });
    const missingType = entries.find((e) => e.status === "LEAVE" && !e.leaveTypeId);
    if (missingType) return toast.error("Choose the leave type for everyone marked Leave");
    try {
      const r = await save({ date, entries }).unwrap();
      toast.success(`Saved ${r.saved}${r.cleared ? ` · cleared ${r.cleared}` : ""}`);
    } catch (e) {
      toast.error(errorText(e, "Couldn't save attendance"));
    }
  };

  const counts = useMemo(() => {
    const c: Record<string, number> = { unmarked: 0 };
    for (const st of data?.staff ?? []) {
      const st2 = current(st.id).status;
      c[st2 ?? "unmarked"] = (c[st2 ?? "unmarked"] ?? 0) + 1;
    }
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, drafts]);

  return (
    <>
      <div className={s.toolbar}>
        <div className={s.toolbarGroup}>
          <Button variant="outline" size="sm" onClick={() => setDate(shiftDay(date, -1))}>
            ← Previous day
          </Button>
          <div style={{ width: 190 }}><Input label="Date" type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>
          <Button variant="outline" size="sm" disabled={date >= today} onClick={() => setDate(shiftDay(date, 1))}>
            Next day →
          </Button>
          {date !== today && (
            <Button variant="ghost" size="sm" onClick={() => setDate(today)}>
              Today
            </Button>
          )}
        </div>
        <div className={s.legend}>
          {STATUS_ORDER.map((k) => (
            <span key={k}>
              <strong>{DAY_STATUS[k].code}</strong> {DAY_STATUS[k].label}
            </span>
          ))}
        </div>
      </div>

      {data?.off && <div className={`${s.banner} ${s.bannerInfo}`}>{shortDate(date)} is a day off for staff ({data.off}). Marks on a day off don't count for pay.</div>}
      {locked && <div className={`${s.banner} ${s.bannerWarn}`}>Payroll for {monthName(date.slice(0, 7))} is final, so this day is locked. The Super Admin can reopen that payroll to make changes.</div>}

      <Card
        title={`Register · ${new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}`}
        subtitle={data ? `${data.staff.length} staff · ${counts.PRESENT ?? 0} present · ${counts.LATE ?? 0} late · ${counts.ABSENT ?? 0} absent · ${counts.LEAVE ?? 0} on leave · ${counts.unmarked} not marked` : undefined}
        action={
          !locked &&
          !future && (
            <Button size="sm" variant="outline" onClick={markAllPresent} title={filtered ? "Only the people shown by the filter" : undefined}>
              {filtered ? "Mark the rest shown present" : "Mark the rest present"}
            </Button>
          )
        }
      >
        {!!all.length && (
          <div style={{ marginBottom: "0.9rem" }}>
            <FilterBar
              search={q}
              onSearch={setQ}
              shown={shown.length}
              total={all.length}
              filters={[
                { key: "cat", label: "Role", value: cat, onChange: setCat, options: categoryOptions(all) },
                {
                  key: "status",
                  label: "Mark",
                  value: statusFilter,
                  onChange: setStatusFilter,
                  options: [
                    { label: "Everyone", value: "" },
                    { label: "Not marked", value: "UNMARKED" },
                    ...STATUS_ORDER.map((k) => ({ label: DAY_STATUS[k].label, value: k })),
                    { label: "Approved leave", value: "APPROVED_LEAVE" },
                    { label: "Changed, not saved", value: "CHANGED" },
                  ],
                },
              ]}
            />
          </div>
        )}
        {isLoading || isFetching ? (
          <Spinner />
        ) : !all.length ? (
          <EmptyState title="No staff on the books on this date" description="Add staff on the Staff page (joining date decides from when they appear here)." />
        ) : !shown.length ? (
          <EmptyState title="No one matches" description="Change the search or filters." />
        ) : (
          <div className={s.rows}>
            {shown.map((st) => {
              const c = current(st.id);
              const dirty = !!drafts[st.id];
              return (
                <div key={st.id} className={`${s.row} ${dirty ? s.rowDirty : ""}`}>
                  <div className={s.who}>
                    <strong>{st.name}</strong>
                    <span className={s.muted}>
                      {[st.employeeCode, CATEGORY_LABEL[st.category] ?? st.category].filter(Boolean).join(" · ")}
                      {st.approvedLeave && (
                        <>
                          {" · "}
                          <Badge tone="info">Approved leave{st.approvedLeave.leaveType ? ` (${st.approvedLeave.leaveType.code})` : ""}</Badge>
                        </>
                      )}
                    </span>
                  </div>
                  <div className={s.statusGroup} role="group" aria-label={`Attendance for ${st.name}`}>
                    {STATUS_ORDER.map((k) => (
                      <button
                        key={k}
                        type="button"
                        title={DAY_STATUS[k].label}
                        aria-pressed={c.status === k}
                        disabled={locked || future}
                        className={`${s.statusBtn} ${c.status === k ? s[`s_${k}`] : ""}`}
                        onClick={() =>
                          edit(st.id, {
                            status: c.status === k ? null : (k as DayStatus),
                            leaveTypeId: k === "LEAVE" ? c.leaveTypeId ?? st.approvedLeave?.leaveType?.id ?? types[0]?.id ?? null : c.leaveTypeId,
                          })
                        }
                      >
                        {DAY_STATUS[k].code}
                      </button>
                    ))}
                  </div>
                  <div className={s.extras}>
                    {c.status === "LEAVE" && (
                      <select aria-label="Leave type" value={c.leaveTypeId ?? ""} disabled={locked} onChange={(e) => edit(st.id, { leaveTypeId: Number(e.target.value) || null })}>
                        <option value="">Leave type…</option>
                        {types.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.code} · {t.name}
                          </option>
                        ))}
                      </select>
                    )}
                    {c.status && c.status !== "ABSENT" && c.status !== "LEAVE" && (
                      <>
                        <input type="time" aria-label="In time" value={c.inTime ?? ""} disabled={locked} onChange={(e) => edit(st.id, { inTime: e.target.value })} />
                        <input type="time" aria-label="Out time" value={c.outTime ?? ""} disabled={locked} onChange={(e) => edit(st.id, { outTime: e.target.value })} />
                      </>
                    )}
                    {c.status === "LATE" && (
                      <label className={s.check} title="Late on a special day without a valid reason — the fine set by the Super Admin is deducted">
                        <input type="checkbox" checked={!!c.lateFine} disabled={locked} onChange={(e) => edit(st.id, { lateFine: e.target.checked })} />
                        Fine (special day, no valid reason)
                      </label>
                    )}
                    {c.status && <input type="text" aria-label="Note" placeholder="Note" maxLength={200} value={c.note ?? ""} disabled={locked} onChange={(e) => edit(st.id, { note: e.target.value })} />}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {dirtyIds.length > 0 && (
        <div className={s.stickyBar}>
          <span>
            {dirtyIds.length} change{dirtyIds.length === 1 ? "" : "s"} not saved yet
          </span>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <Button variant="ghost" onClick={() => setDrafts({})}>
              Undo changes
            </Button>
            <Button onClick={submit} isLoading={saving}>
              Save register
            </Button>
          </div>
        </div>
      )}
    </>
  );
};

const MonthlyRegister = ({ month, setMonth, openDay }: { month: string; setMonth: (m: string) => void; openDay: (d: string) => void }) => {
  const { data, isLoading, isFetching } = useGetStaffMonthQuery(month);
  const { data: site } = useGetPublicWebsiteDataQuery();
  const can = useCan();
  const { data: settings } = useGetPayrollSettingsQuery(undefined, { skip: !can("payroll") });
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [flag, setFlag] = useState("");
  const all = data?.staff ?? [];
  const days = data?.days ?? [];
  const shown = all.filter(
    (st) =>
      matchText(q, st.name, st.employeeCode) &&
      (!cat || st.category === cat) &&
      (!flag ||
        (flag === "UNMARKED" && st.summary.unmarked > 0) ||
        (flag === "UNPAID" && st.summary.unpaidDays > 0) ||
        (flag === "LATE" && st.summary.late > 0) ||
        (flag === "ABSENT" && st.summary.absent > 0) ||
        (flag === "FULL" && !st.summary.unmarked && !st.summary.unpaidDays))
  );

  const print = (blank: boolean) => {
    if (!data) return;
    printStaffRegister({
      school: site?.settings,
      monthLabel: monthName(month),
      days: data.days,
      blank,
      times: settings ? { reporting: settings.rules.reportingTime, leaving: settings.rules.leavingTime } : undefined,
      rows: shown.map((st) => ({
        name: st.name,
        code: st.employeeCode,
        role: CATEGORY_LABEL[st.category] ?? st.category,
        marks: st.marks,
        totals: {
          present: st.summary.present + st.summary.duty,
          late: st.summary.late,
          absent: st.summary.absent,
          leave: Object.values(st.summary.leave).reduce((a, l) => a + l.paid + l.unpaid, 0),
          unpaid: st.summary.unpaidDays,
        },
      })),
    });
  };

  return (
    <>
      <div className={s.toolbar}>
        <div className={s.toolbarGroup}>
          <div style={{ width: 190 }}><Input label="Month" type="month" value={month} max={todayLocal().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
        </div>
        <div className={s.toolbarGroup}>
          <Button variant="outline" size="sm" onClick={() => print(true)} disabled={!data}>
            Print blank register
          </Button>
          <Button size="sm" onClick={() => print(false)} disabled={!data}>
            Print this month
          </Button>
        </div>
      </div>
      {data?.locked && <div className={`${s.banner} ${s.bannerWarn}`}>Payroll for {monthName(month)} is final — this month is locked.</div>}
      <Card title={`Staff register · ${monthName(month)}`} subtitle="Click a date to open that day's register. Unpaid = absent + half days + leave beyond the quota + late marks turned into days with no leave left.">
        {isLoading || isFetching ? (
          <Spinner />
        ) : !all.length ? (
          <EmptyState title="No staff this month" />
        ) : (
          <>
          <div style={{ marginBottom: "0.9rem" }}>
            <FilterBar
              search={q}
              onSearch={setQ}
              shown={shown.length}
              total={all.length}
              filters={[
                { key: "cat", label: "Role", value: cat, onChange: setCat, options: categoryOptions(all) },
                {
                  key: "flag",
                  label: "Show",
                  value: flag,
                  onChange: setFlag,
                  width: 200,
                  options: [
                    { label: "Everyone", value: "" },
                    { label: "Has days not marked", value: "UNMARKED" },
                    { label: "Has unpaid days", value: "UNPAID" },
                    { label: "Was late", value: "LATE" },
                    { label: "Was absent", value: "ABSENT" },
                    { label: "Full month, all paid", value: "FULL" },
                  ],
                },
              ]}
            />
          </div>
          {!shown.length ? (
            <EmptyState title="No one matches" description="Change the search or filters." />
          ) : (
          <div className={s.gridWrap}>
            <table className={s.grid}>
              <thead>
                <tr>
                  <th className={s.nameCol}>Name</th>
                  {days.map((d) => (
                    <th key={d.date} className={`${s.dayHead} ${d.off ? s.offCell : ""}`} title={d.off ?? "Open this day"} onClick={() => openDay(d.date)}>
                      {Number(d.date.slice(8))}
                    </th>
                  ))}
                  <th className={s.sumCol} title="Present (incl. on duty)">P</th>
                  <th className={s.sumCol} title="Late">L</th>
                  <th className={s.sumCol} title="Absent">A</th>
                  <th className={s.sumCol} title="Leave days">Lv</th>
                  <th className={s.sumCol} title="Not marked">?</th>
                  <th className={s.sumCol} title="Unpaid days">Unpaid</th>
                  <th className={s.sumCol} title="Leave left this year">Left</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((st) => (
                  <tr key={st.id}>
                    <td className={s.nameCol}>
                      <strong>{st.name}</strong>
                      <div className={s.muted}>{CATEGORY_LABEL[st.category] ?? st.category}</div>
                    </td>
                    {days.map((d) => {
                      const m = st.marks[d.date];
                      const code = m && !["P", "L", "HD", "A", "D"].includes(m) ? "LV" : m;
                      return (
                        <td key={d.date} className={d.off ? s.offCell : code ? s[`c_${code}`] : ""} title={d.off ?? undefined}>
                          {d.off ? "" : m ?? ""}
                        </td>
                      );
                    })}
                    <td className={s.sumCol}>{st.summary.present + st.summary.duty}</td>
                    <td className={s.sumCol}>{st.summary.late}</td>
                    <td className={s.sumCol}>{st.summary.absent}</td>
                    <td className={s.sumCol}>{Object.values(st.summary.leave).reduce((a, l) => a + l.paid + l.unpaid, 0)}</td>
                    <td className={s.sumCol}>{st.summary.unmarked || ""}</td>
                    <td className={s.sumCol}>{st.summary.unpaidDays || ""}</td>
                    <td className={s.sumCol} title={st.balances.map((b) => `${b.code}: ${b.left} of ${b.quota} left`).join("\n")}>
                      {st.balances.map((b) => `${b.code} ${b.left}`).join(" · ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
          </>
        )}
      </Card>
    </>
  );
};

const StaffAttendancePage = () => {
  const [tab, setTab] = useState<"day" | "month">("day");
  const [date, setDate] = useState(todayLocal());
  const [month, setMonth] = useState(todayLocal().slice(0, 7));

  return (
    <div className={s.page}>
      <PageHeader title="Staff Attendance" subtitle="Entered by the office from the paper register · leave approved on the Leave page fills in by itself" />
      <div className={tabStyles.tabs} role="tablist">
        <button type="button" role="tab" aria-selected={tab === "day"} className={[tabStyles.tab, tab === "day" ? tabStyles.tabActive : ""].join(" ")} onClick={() => setTab("day")}>
          Daily register
        </button>
        <button type="button" role="tab" aria-selected={tab === "month"} className={[tabStyles.tab, tab === "month" ? tabStyles.tabActive : ""].join(" ")} onClick={() => setTab("month")}>
          Month
        </button>
      </div>
      {tab === "day" ? (
        <DailyRegister date={date} setDate={setDate} />
      ) : (
        <MonthlyRegister
          month={month}
          setMonth={setMonth}
          openDay={(d) => {
            setDate(d);
            setTab("day");
          }}
        />
      )}
    </div>
  );
};

export default StaffAttendancePage;
