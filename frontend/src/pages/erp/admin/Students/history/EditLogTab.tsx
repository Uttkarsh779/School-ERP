import { Badge, EmptyState, Spinner } from "../../../../../components/ui";
import { useGetStudentEditLogQuery } from "../../../../../store/api/studentEdit.api";
import { ChangesTable } from "../../../../../components/shared/ProfileRequests/ProfileRequestsPanel";

const SOURCE = {
  OFFICE: { label: "Office", tone: "primary" },
  CLASS_TEACHER: { label: "Class teacher", tone: "info" },
  CLASS_SHEET: { label: "Class teacher (class sheet)", tone: "info" },
  STUDENT_REQUEST: { label: "Student's request, approved", tone: "success" },
  BULK: { label: "Bulk change", tone: "neutral" },
} as const;

// Who changed this student's details, when, and from where (old → new). Aadhaar / APAAR
// numbers show only their last 4 characters here.
const EditLogTab = ({ studentId }: { studentId: number }) => {
  const { data: log = [], isLoading, isError } = useGetStudentEditLogQuery(studentId);
  if (isLoading) return <Spinner />;
  if (isError) return <EmptyState title="Couldn't load the change history" />;
  if (!log.length) return <EmptyState title="No changes recorded yet" description="From now on, every change to this student's details is listed here: who made it, when, and the old and new values." />;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.8rem" }}>
      {log.map((e) => {
        const src = SOURCE[e.source] ?? { label: e.source, tone: "neutral" as const };
        return (
          <div key={e.id} style={{ border: "1px solid var(--erp-border)", borderRadius: 10, padding: "0.75rem 0.9rem", background: "var(--erp-surface)" }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem 0.8rem", alignItems: "center", marginBottom: "0.4rem" }}>
              <strong>{e.by}</strong>
              <Badge tone={src.tone}>{src.label}</Badge>
              <span style={{ color: "var(--erp-text-muted)", fontSize: "0.85rem" }}>
                {new Date(e.at).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}
              </span>
            </div>
            <ChangesTable changes={e.changes} />
          </div>
        );
      })}
    </div>
  );
};

export default EditLogTab;
