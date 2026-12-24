import { Fragment, useMemo, useState } from "react";
import { Badge, Button, Card, EmptyState, Icon, Input, Select, Spinner, Table } from "../../../../components/ui";
import type { TableColumn } from "../../../../components/ui";
import { printDailyTransport } from "../../../../components/shared/Print/transportDailyPrint";
import { useGetPublicWebsiteDataQuery } from "../../../../store/api/cms.api";
import { useGetDailyTransportQuery } from "../../../../store/api/transport.api";
import type { DailyTransport, DailyTransportFilters, TransportTally } from "../../../../store/api/transport.api";
import styles from "./TransportDaily.module.css";

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const todayIST = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const vehicleName = (v: { id: number | null; vehicleType: string | null; vehicleNo: string | null }) =>
  v.id ? `${v.vehicleType ? `${v.vehicleType} · ` : ""}${v.vehicleNo}` : "No vehicle set";
const STATUS: Record<string, { label: string; tone: "danger" | "warning" | "neutral" }> = {
  ABSENT: { label: "Absent", tone: "danger" },
  LEAVE: { label: "Leave", tone: "warning" },
  NOT_MARKED: { label: "Not marked", tone: "neutral" },
};

type Village = DailyTransport["villages"][number];
type Absentee = DailyTransport["absentees"][number];

const SeatBar = ({ used, seats }: { used: number; seats: number | null }) => {
  if (!seats) return <span className={styles.muted}>—</span>;
  const pct = Math.min(100, Math.round((used / seats) * 100));
  return (
    <div title={`${used} of ${seats} seats`}>
      <span className={used > seats ? styles.bad : undefined}>
        {used}/{seats}
      </span>
      <div className={styles.bar}>
        <div className={`${styles.barFill} ${used > seats ? styles.barOver : ""}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
};

const Counts = ({ t }: { t: TransportTally }) => (
  <>
    <td className={styles.num}>{t.students}</td>
    <td className={`${styles.num} ${styles.good}`}>{t.came}</td>
    <td className={`${styles.num} ${t.absent ? styles.bad : ""}`}>{t.absent}</td>
    <td className={styles.num}>{t.leave}</td>
    <td className={`${styles.num} ${styles.muted}`}>{t.notMarked}</td>
  </>
);

// Daily transport: from today's class attendance, how many transport students came by each
// vehicle, trip (route) and village; who is absent; seats used; transport dues; data to fix.
const TransportDailySection = () => {
  const [filters, setFilters] = useState({ date: todayIST(), vehicleType: "", vehicleId: "", routeId: "", villageId: "", classSectionId: "" });
  const [open, setOpen] = useState<string[]>([]);
  const params: DailyTransportFilters = useMemo(
    () => ({
      date: filters.date,
      ...(filters.vehicleType ? { vehicleType: filters.vehicleType } : {}),
      ...(filters.vehicleId ? { vehicleId: Number(filters.vehicleId) } : {}),
      ...(filters.routeId ? { routeId: Number(filters.routeId) } : {}),
      ...(filters.villageId ? { villageId: Number(filters.villageId) } : {}),
      ...(filters.classSectionId ? { classSectionId: Number(filters.classSectionId) } : {}),
    }),
    [filters]
  );
  const { data, isFetching, isError, refetch } = useGetDailyTransportQuery(params);
  const { data: site } = useGetPublicWebsiteDataQuery();
  const set = (k: keyof typeof filters, v: string) => setFilters((f) => ({ ...f, [k]: v }));
  const filtered = Boolean(filters.vehicleType || filters.vehicleId || filters.routeId || filters.villageId || filters.classSectionId);

  const o = data?.options;
  const routeOptions = (o?.routes ?? [])
    .filter((r) => !filters.vehicleId || String(r.vehicleId) === filters.vehicleId)
    .map((r) => ({ label: `${r.routeName}${r.tripNo ? ` · Trip ${r.tripNo}` : ""}`, value: String(r.id) }));

  const filterLabel = [
    filters.vehicleType && `Type: ${filters.vehicleType === "-" ? "not set" : filters.vehicleType}`,
    filters.vehicleId && `Vehicle: ${filters.vehicleId === "-1" ? "none" : o?.vehicles.find((v) => String(v.id) === filters.vehicleId)?.vehicleNo}`,
    filters.routeId && `Route: ${filters.routeId === "-1" ? "none" : o?.routes.find((r) => String(r.id) === filters.routeId)?.routeName}`,
    filters.villageId && `Village: ${o?.villages.find((v) => String(v.id) === filters.villageId)?.name}`,
    filters.classSectionId && `Class: ${(() => { const c = o?.classes.find((x) => String(x.id) === filters.classSectionId); return c ? `${c.className} ${c.section}` : ""; })()}`,
  ]
    .filter(Boolean)
    .join(" · ") || "All vehicles";

  const toggle = (k: string) => setOpen((x) => (x.includes(k) ? x.filter((y) => y !== k) : [...x, k]));

  const villageColumns: TableColumn<Village>[] = [
    { key: "name", label: "Village / location", sortValue: (v) => v.name, render: (v) => <strong>{v.name}</strong> },
    { key: "route", label: "Route", sortValue: (v) => v.routeName, render: (v) => v.routeName ?? <Badge tone="warning">No trip</Badge> },
    { key: "vehicle", label: "Vehicle", sortValue: (v) => v.vehicleNo, render: (v) => v.vehicleNo ?? "—" },
    { key: "students", label: "Students", sortValue: (v) => v.tally.students, render: (v) => v.tally.students },
    { key: "came", label: "Came", sortValue: (v) => v.tally.came, render: (v) => <span className={styles.good}>{v.tally.came}</span> },
    { key: "absent", label: "Absent", sortValue: (v) => v.tally.absent, render: (v) => <span className={v.tally.absent ? styles.bad : undefined}>{v.tally.absent}</span> },
    { key: "leave", label: "Leave", sortValue: (v) => v.tally.leave, render: (v) => v.tally.leave },
    { key: "nm", label: "Not marked", sortValue: (v) => v.tally.notMarked, render: (v) => <span className={styles.muted}>{v.tally.notMarked}</span> },
    { key: "dues", label: "Transport dues", sortValue: (v) => v.tally.dues, render: (v) => (v.tally.dues ? inr(v.tally.dues) : "—") },
  ];

  const absentColumns: TableColumn<Absentee>[] = [
    { key: "name", label: "Student", sortValue: (a) => a.name, render: (a) => <strong>{a.name}</strong> },
    { key: "class", label: "Class", sortValue: (a) => `${a.className} ${a.section}`, render: (a) => `${a.className} ${a.section}` },
    { key: "roll", label: "Roll", sortValue: (a) => a.rollNo, render: (a) => a.rollNo },
    { key: "village", label: "Village", sortValue: (a) => a.villageName, render: (a) => a.villageName },
    { key: "route", label: "Route", sortValue: (a) => a.routeName, render: (a) => a.routeName ?? "—" },
    { key: "vehicle", label: "Vehicle", sortValue: (a) => a.vehicleNo, render: (a) => a.vehicleNo ?? "—" },
    { key: "status", label: "Status", sortValue: (a) => a.status, render: (a) => <Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge> },
    { key: "phone", label: "Parent mobile", render: (a) => (a.phone ? <a href={`tel:${a.phone}`}>{a.phone}</a> : "—") },
  ];

  const t = data?.total;
  const issues = data?.issues;
  const issueCount = issues ? issues.routeMismatch.length + issues.villagesWithoutTrip.length + issues.tripsWithoutVehicle.length + issues.onRouteWithoutVillage.length : 0;
  const duesRows = (data?.vehicles ?? []).filter((v) => v.tally.dues > 0);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      <Card
        title="Daily transport"
        subtitle="Morning pick-up, counted from class attendance: how many transport students came by each vehicle, trip and village"
        action={
          data && data.total.students > 0 ? (
            <Button variant="outline" size="sm" icon={<Icon name="printer" size={16} />} onClick={() => printDailyTransport(data, { school: site?.settings, filterLabel })}>
              Print
            </Button>
          ) : undefined
        }
      >
        <div className={styles.filters}>
          <Input label="Date" type="date" value={filters.date} max={todayIST()} onChange={(e) => set("date", e.target.value || todayIST())} />
          <Select
            label="Vehicle type"
            value={filters.vehicleType}
            onChange={(e) => set("vehicleType", e.target.value)}
            options={[{ label: "All types", value: "" }, ...(o?.vehicleTypes ?? []).map((x) => ({ label: x, value: x })), { label: "Not set", value: "-" }]}
          />
          <Select
            label="Vehicle"
            value={filters.vehicleId}
            onChange={(e) => setFilters((f) => ({ ...f, vehicleId: e.target.value, routeId: "" }))}
            options={[
              { label: "All vehicles", value: "" },
              ...(o?.vehicles ?? [])
                .filter((v) => !filters.vehicleType || filters.vehicleType === "-" || v.vehicleType === filters.vehicleType)
                .map((v) => ({ label: `${v.vehicleType ? `${v.vehicleType} · ` : ""}${v.vehicleNo}`, value: String(v.id) })),
              { label: "No vehicle set", value: "-1" },
            ]}
          />
          <Select label="Route / trip" value={filters.routeId} onChange={(e) => set("routeId", e.target.value)} options={[{ label: "All routes", value: "" }, ...routeOptions, { label: "No trip set", value: "-1" }]} />
          <Select label="Village" value={filters.villageId} onChange={(e) => set("villageId", e.target.value)} options={[{ label: "All villages", value: "" }, ...(o?.villages ?? []).map((v) => ({ label: v.name, value: String(v.id) }))]} />
          <Select
            label="Class"
            value={filters.classSectionId}
            onChange={(e) => set("classSectionId", e.target.value)}
            options={[{ label: "All classes", value: "" }, ...(o?.classes ?? []).map((c) => ({ label: `${c.className} ${c.section}`, value: String(c.id) }))]}
          />
          {filtered && (
            <Button variant="ghost" onClick={() => setFilters((f) => ({ date: f.date, vehicleType: "", vehicleId: "", routeId: "", villageId: "", classSectionId: "" }))}>
              Clear filters
            </Button>
          )}
        </div>
      </Card>

      {isFetching && !data ? (
        <Spinner />
      ) : isError || !data || !t ? (
        <EmptyState title="Couldn't load the transport report" description="Please try again." action={<Button onClick={() => refetch()}>Try again</Button>} />
      ) : t.students === 0 ? (
        <EmptyState title="No transport students" description={filtered ? "Nobody matches these filters on this day." : "No student had school transport on this day."} />
      ) : (
        <>
          {data.attendance.waiting > 0 && (
            <div className={styles.notice}>
              Attendance is taken in <b>{data.attendance.classesMarked}</b> of <b>{data.attendance.classesWithTransport}</b> classes so far.{" "}
              <b>{data.attendance.waiting}</b> transport student{data.attendance.waiting === 1 ? "" : "s"} are waiting for their class attendance, so the counts will grow through the day.
            </div>
          )}

          <div className={styles.tiles}>
            <div className={styles.tile}>
              <div className={styles.tileLabel}>Transport students</div>
              <div className={styles.tileValue}>{t.students}</div>
              <div className={styles.tileSub}>{data.vehicles.filter((v) => v.id).length} vehicles · {data.seats || "—"} seats</div>
            </div>
            <div className={styles.tile}>
              <div className={styles.tileLabel}>Came today</div>
              <div className={`${styles.tileValue} ${styles.good}`}>{t.came}</div>
              <div className={styles.tileSub}>{t.late ? `${t.late} late` : "present"}</div>
            </div>
            <div className={styles.tile}>
              <div className={styles.tileLabel}>Absent</div>
              <div className={`${styles.tileValue} ${t.absent ? styles.bad : ""}`}>{t.absent}</div>
            </div>
            <div className={styles.tile}>
              <div className={styles.tileLabel}>On leave</div>
              <div className={styles.tileValue}>{t.leave}</div>
            </div>
            <div className={styles.tile}>
              <div className={styles.tileLabel}>Not marked yet</div>
              <div className={styles.tileValue}>{t.notMarked}</div>
            </div>
            <div className={styles.tile}>
              <div className={styles.tileLabel}>Transport dues</div>
              <div className={`${styles.tileValue} ${t.dues ? styles.bad : ""}`}>{t.dues ? inr(t.dues) : "₹0"}</div>
              <div className={styles.tileSub}>{t.duesStudents} students</div>
            </div>
          </div>

          <Card title="By vehicle and trip" subtitle="Click a vehicle to see its trips and villages. Seats compare each trip's students with the vehicle's seats.">
            <div className={styles.tableWrap}>
              <table className={styles.grid}>
                <thead>
                  <tr>
                    <th>Vehicle / trip</th>
                    <th>Driver</th>
                    <th className={styles.num}>Students</th>
                    <th className={styles.num}>Came</th>
                    <th className={styles.num}>Absent</th>
                    <th className={styles.num}>Leave</th>
                    <th className={styles.num}>Not marked</th>
                    <th>Seats used today</th>
                  </tr>
                </thead>
                <tbody>
                  {data.vehicles.map((v) => {
                    const key = `v${v.id ?? "none"}`;
                    const isOpen = open.includes(key);
                    const busiest = v.trips.reduce((m, x) => Math.max(m, x.tally.came), 0);
                    return (
                      <Fragment key={key}>
                        <tr className={styles.vehRow} onClick={() => toggle(key)}>
                          <td>
                            <strong>{isOpen ? "▾" : "▸"} {vehicleName(v)}</strong>
                            <div className={styles.muted}>
                              {v.model ? `${v.model} · ` : ""}
                              {v.trips.length} trip{v.trips.length === 1 ? "" : "s"}
                              {v.trips.some((x) => x.overCapacity) && <span className={styles.bad}> · more students than seats</span>}
                            </div>
                          </td>
                          <td>
                            {v.driverName ?? "—"}
                            {v.driverContact && <div className={styles.muted}>{v.driverContact}</div>}
                          </td>
                          <Counts t={v.tally} />
                          <td>
                            <SeatBar used={busiest} seats={v.capacity} />
                          </td>
                        </tr>
                        {isOpen &&
                          v.trips.map((x) => (
                            <tr key={`${key}-${x.id ?? "none"}`} className={styles.tripRow}>
                              <td colSpan={2}>
                                <strong>
                                  {x.tripNo ? `Trip ${x.tripNo} · ` : ""}
                                  {x.routeName}
                                </strong>
                                {x.startTime && <span className={styles.muted}> · leaves {x.startTime}</span>}
                                {x.overCapacity && <Badge tone="danger">{x.tally.students} students, {v.capacity} seats</Badge>}
                                <div className={styles.villages}>
                                  {x.villages.map((vl) => (
                                    <span key={vl.id} className={styles.chip} title={`${vl.tally.came} came of ${vl.tally.students}`}>
                                      {vl.name} <b>{vl.tally.came}</b>/{vl.tally.students}
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <Counts t={x.tally} />
                              <td>
                                <SeatBar used={x.tally.came} seats={v.capacity} />
                              </td>
                            </tr>
                          ))}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <div className={styles.twoCol}>
            <Card title="By vehicle type">
              <table className={styles.grid}>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th className={styles.num}>Vehicles</th>
                    <th className={styles.num}>Students</th>
                    <th className={styles.num}>Came</th>
                    <th className={styles.num}>Absent</th>
                    <th className={styles.num}>Leave</th>
                    <th className={styles.num}>Not marked</th>
                  </tr>
                </thead>
                <tbody>
                  {data.types.map((x) => (
                    <tr key={x.type}>
                      <td>
                        <strong>{x.type}</strong>
                      </td>
                      <td className={styles.num}>{x.vehicles}</td>
                      <Counts t={x.tally} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>

            <Card title="Transport dues by vehicle" subtitle="Unpaid transport fee (bills from January 2027; the opening Previous Dues aren't split by fee)">
              {duesRows.length === 0 ? (
                <p className={styles.muted}>No unpaid transport fees.</p>
              ) : (
                <table className={styles.grid}>
                  <thead>
                    <tr>
                      <th>Vehicle / trip</th>
                      <th className={styles.num}>Students owing</th>
                      <th className={styles.num}>Dues</th>
                    </tr>
                  </thead>
                  <tbody>
                    {duesRows.map((v) => (
                      <Fragment key={`d${v.id ?? "none"}`}>
                        <tr>
                          <td>
                            <strong>{vehicleName(v)}</strong>
                          </td>
                          <td className={styles.num}>{v.tally.duesStudents}</td>
                          <td className={`${styles.num} ${styles.bad}`}>{inr(v.tally.dues)}</td>
                        </tr>
                        {v.trips
                          .filter((x) => x.tally.dues > 0)
                          .map((x) => (
                            <tr key={`d${v.id}-${x.id}`} className={styles.tripRow}>
                              <td>{x.routeName}</td>
                              <td className={styles.num}>{x.tally.duesStudents}</td>
                              <td className={styles.num}>{inr(x.tally.dues)}</td>
                            </tr>
                          ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>

          <Card title="By village / location" subtitle="Click a heading to sort">
            <Table columns={villageColumns} data={data.villages} keyField="id" />
          </Card>

          <Card title={`Transport students not in school (${data.absentees.length})`} subtitle="Absent or on leave, plus anyone left unmarked in a class that has taken attendance. Call the parent if needed.">
            {data.absentees.length === 0 ? <p className={styles.muted}>Nobody so far.</p> : <Table columns={absentColumns} data={data.absentees} keyField="studentId" />}
          </Card>

          {issueCount > 0 && issues && (
            <Card title={`To fix (${issueCount})`} subtitle="Transport records that don't line up. Fixing them makes the counts above right.">
              {issues.tripsWithoutVehicle.length > 0 && (
                <>
                  <strong>Trips with no vehicle ({issues.tripsWithoutVehicle.length})</strong>
                  <p className={styles.muted}>Set the vehicle in Trips &amp; Routes: {issues.tripsWithoutVehicle.map((x) => x.routeName).join(", ")}</p>
                </>
              )}
              {issues.villagesWithoutTrip.length > 0 && (
                <>
                  <strong>Villages not on any trip ({issues.villagesWithoutTrip.length})</strong>
                  <p className={styles.muted}>Students here are counted by their own route only. Put the village on a trip in Trips &amp; Routes.</p>
                  <ul className={styles.issueList}>
                    {issues.villagesWithoutTrip.map((x) => (
                      <li key={x.id}>
                        {x.name} — {x.students} student{x.students === 1 ? "" : "s"}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {issues.routeMismatch.length > 0 && (
                <>
                  <strong>Students riding a different trip from their village ({issues.routeMismatch.length})</strong>
                  <p className={styles.muted}>These students have their own trip set, so it's used instead of their village's trip. If they ride with their village, set their trip back to Village's trip (Students → the student → Transport).</p>
                  <ul className={styles.issueList}>
                    {issues.routeMismatch.map((x) => (
                      <li key={x.studentId}>
                        {x.name} ({x.className} {x.section}), {x.villageName}: student on <b>{x.studentRoute}</b>, village on <b>{x.villageRoute}</b>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {issues.onRouteWithoutVillage.length > 0 && (
                <>
                  <strong>On a route but no village / transport fee ({issues.onRouteWithoutVillage.length})</strong>
                  <p className={styles.muted}>They aren't counted or billed for transport. Assign their village in Locations &amp; Student Assignments, or clear the route.</p>
                  <ul className={styles.issueList}>
                    {issues.onRouteWithoutVillage.map((x) => (
                      <li key={x.id}>
                        {x.name} ({x.className} {x.section}, {x.admissionNo}) — {x.routeName}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
};

export default TransportDailySection;
