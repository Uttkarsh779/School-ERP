import { Card } from "../../ui";
import { shortDate, todayLocal, useGetMyCoversQuery } from "../../../store/api/staffPayroll.api";

// A teacher's cover (substitution) periods for today and the coming week. Hidden when none.
const MyCoversCard = () => {
  const { data = [] } = useGetMyCoversQuery();
  if (!data.length) return null;
  const today = todayLocal();
  return (
    <div style={{ marginBottom: "1.25rem" }}>
      <Card title="Cover periods" subtitle="Classes you are taking for a teacher who is away">
        <ul style={{ margin: 0, paddingLeft: "1.1rem", display: "grid", gap: "0.35rem", fontSize: "0.92rem" }}>
          {data.map((c) => (
            <li key={c.id}>
              <strong>{c.date === today ? "Today" : shortDate(c.date)}</strong> · Period {c.periodNumber} · {c.className}
              {c.subject ? ` (${c.subject})` : ""}
              {c.room ? ` · Room ${c.room}` : ""} · for {c.forTeacher}
              {c.note ? ` — ${c.note}` : ""}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
};

export default MyCoversCard;
