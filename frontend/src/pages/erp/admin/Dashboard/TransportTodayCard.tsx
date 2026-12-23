import { useNavigate } from "react-router-dom";
import { Badge, Button, Card, Spinner } from "../../../../components/ui";
import { useGetDailyTransportQuery } from "../../../../store/api/transport.api";
import styles from "./DashboardPage.module.css";

const MiniStat = ({ label, value }: { label: string; value: string | number }) => (
  <div className={styles.miniStat}>
    <div className={styles.miniStatValue}>{value}</div>
    <div className={styles.miniStatLabel}>{label}</div>
  </div>
);

// Today's transport on the Super Admin dashboard: how many transport students came, by vehicle
// and by village, from today's class attendance. Full view with filters: Transport → Daily.
const TransportTodayCard = () => {
  const navigate = useNavigate();
  const { data, isLoading, isError } = useGetDailyTransportQuery({}, { pollingInterval: 5 * 60_000 });
  const t = data?.total;
  const topVillages = (data?.villages ?? []).slice(0, 8);

  return (
    <Card
      title="Transport today"
      subtitle="Transport students who came, from class attendance"
      action={<Button size="sm" variant="ghost" onClick={() => navigate("/admin/transport")}>Daily transport →</Button>}
    >
      {isLoading ? (
        <Spinner />
      ) : isError || !data || !t ? (
        <p className={styles.widgetMuted}>This summary couldn't be loaded right now.</p>
      ) : t.students === 0 ? (
        <p className={styles.widgetMuted}>No students on school transport.</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
          <div className={styles.miniStatRow}>
            <MiniStat label="On transport" value={t.students} />
            <MiniStat label="Came" value={t.came} />
            <MiniStat label="Absent / leave" value={t.absent + t.leave} />
            <MiniStat label="Not marked yet" value={t.notMarked} />
          </div>
          {data.attendance.waiting > 0 && (
            <p className={styles.widgetMuted}>
              Attendance taken in {data.attendance.classesMarked} of {data.attendance.classesWithTransport} classes so far.
            </p>
          )}
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
            <thead>
              <tr style={{ textAlign: "left", color: "var(--erp-text-muted)", fontSize: "0.75rem", textTransform: "uppercase" }}>
                <th style={{ padding: "0.3rem 0" }}>Vehicle</th>
                <th style={{ textAlign: "right" }}>Trips</th>
                <th style={{ textAlign: "right" }}>Came / students</th>
                <th style={{ textAlign: "right" }}>Seats</th>
              </tr>
            </thead>
            <tbody>
              {data.vehicles.map((v) => (
                <tr key={v.id ?? "none"} style={{ borderTop: "1px solid var(--erp-border)" }}>
                  <td style={{ padding: "0.35rem 0" }}>
                    {v.id ? (
                      <>
                        {v.vehicleType && <Badge tone="info">{v.vehicleType}</Badge>} {v.vehicleNo}
                      </>
                    ) : (
                      <span style={{ color: "var(--erp-text-muted)" }}>No vehicle set</span>
                    )}
                  </td>
                  <td style={{ textAlign: "right" }}>{v.trips.length}</td>
                  <td style={{ textAlign: "right" }}>
                    <strong>{v.tally.came}</strong> / {v.tally.students}
                  </td>
                  <td style={{ textAlign: "right", color: v.trips.some((x) => x.overCapacityToday) ? "var(--erp-danger-700, #b42318)" : undefined }}>
                    {v.capacity ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {topVillages.length > 0 && (
            <div>
              <div className={styles.widgetMuted} style={{ marginBottom: 4 }}>Biggest villages (came / students)</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {topVillages.map((v) => (
                  <span key={v.id} style={{ fontSize: "0.8rem", border: "1px solid var(--erp-border)", borderRadius: 999, padding: "0.1rem 0.55rem" }}>
                    {v.name} <b>{v.tally.came}</b>/{v.tally.students}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
};

export default TransportTodayCard;
