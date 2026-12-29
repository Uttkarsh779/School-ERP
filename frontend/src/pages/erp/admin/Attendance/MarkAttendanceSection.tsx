import { useEffect, useMemo, useState } from "react";
import { toast } from "react-toastify";
import { Badge, Button, Card, EmptyState, Input, Select, Spinner } from "../../../../components/ui";
import { useGetClassSectionsQuery } from "../../../../store/api/classSections.api";
import { useGetStudentsQuery } from "../../../../store/api/students.api";
import { useGetClassAttendanceQuery, useMarkAttendanceMutation } from "../../../../store/api/attendance.api";
import styles from "./AdminAttendancePage.module.css";

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

const STATUS_OPTIONS: Array<{ value: AttendanceStatus; label: string; tone: "success" | "danger" | "warning" | "info" }> = [
  { value: "PRESENT", label: "Present", tone: "success" },
  { value: "ABSENT", label: "Absent", tone: "danger" },
  { value: "LATE", label: "Late", tone: "warning" },
  { value: "LEAVE", label: "Leave", tone: "info" },
];

const getErrorMessage = (err: unknown, fallback: string): string => {
  if (err && typeof err === "object" && "data" in err && err.data && typeof err.data === "object" && "message" in err.data) {
    return String((err.data as { message: string }).message);
  }
  return fallback;
};

const MarkAttendanceSection = () => {
  const { data: classSections } = useGetClassSectionsQuery();
  const [classSectionId, setClassSectionId] = useState<number | "">("");
  const [date, setDate] = useState(todayIst);
  const [statuses, setStatuses] = useState<Record<number, AttendanceStatus>>({});
  const [savedCounts, setSavedCounts] = useState<{ PRESENT: number; ABSENT: number; LATE: number; LEAVE: number } | null>(null);

  const {
    currentData: rawStudents,
    isLoading: studentsLoading,
    isFetching: studentsFetching,
  } = useGetStudentsQuery({ classSectionId: classSectionId as number }, { skip: classSectionId === "" });

  const students = useMemo(() => (rawStudents ?? []).filter((s) => s.isActive !== false), [rawStudents]);

  const { currentData: attendanceRecords, isFetching: attendanceFetching } = useGetClassAttendanceQuery(
    { classSectionId: classSectionId === "" ? 0 : classSectionId, date },
    { skip: classSectionId === "" }
  );

  const [markAttendance, { isLoading: isSaving }] = useMarkAttendanceMutation();

  useEffect(() => {
    if (!rawStudents || attendanceFetching) return;
    const existing = new Map((attendanceRecords ?? []).map((r) => [r.studentId, r.status]));
    const next: Record<number, AttendanceStatus> = {};
    for (const s of students) {
      next[s.id] = existing.get(s.id) ?? "PRESENT";
    }
    setStatuses(next);
    setSavedCounts(null);
  }, [rawStudents, students, attendanceRecords, attendanceFetching]);

  const markAllPresent = () => {
    const next: Record<number, AttendanceStatus> = {};
    for (const s of students) next[s.id] = "PRESENT";
    setStatuses(next);
    setSavedCounts(null);
  };

  const handleSave = async () => {
    if (classSectionId === "" || students.length === 0) return;
    const entries = students.map((s) => ({ studentId: s.id, status: statuses[s.id] ?? "PRESENT" }));
    try {
      const results = await markAttendance({ classSectionId, date, entries }).unwrap();
      const failures = results.filter((r) => !r.success);
      if (failures.length === 0) {
        setSavedCounts(counts);
        toast.success("Attendance saved for the whole class.");
      } else {
        toast.error(`${failures.length} of ${results.length} student(s) could not be saved.`);
      }
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to save attendance."));
    }
  };

  const counts = useMemo(() => {
    const c = { PRESENT: 0, ABSENT: 0, LATE: 0, LEAVE: 0 };
    for (const s of students) {
      const st = statuses[s.id] ?? "PRESENT";
      c[st] += 1;
    }
    return c;
  }, [students, statuses]);

  const alreadyMarked = (attendanceRecords?.length ?? 0) > 0;

  return (
    <div className={styles.section}>
      <div className={styles.filters}>
        <Select
          label="Class section"
          placeholder="Select a class section"
          value={classSectionId === "" ? "" : String(classSectionId)}
          onChange={(e) => setClassSectionId(e.target.value ? Number(e.target.value) : "")}
          options={(classSections ?? []).map((c) => ({
            label: `${c.className} - ${c.section}${c.classTeacher?.user?.name ? ` (${c.classTeacher.user.name})` : ""}`,
            value: c.id,
          }))}
        />
        <Input label="Date" type="date" max={todayIst()} value={date} onChange={(e) => setDate(e.target.value || todayIst())} />
      </div>

      {classSectionId === "" ? (
        <EmptyState
          title="Select a class section"
          description="Choose any class section above to mark or update attendance (for example, when its class teacher is absent)."
        />
      ) : studentsLoading || studentsFetching || attendanceFetching ? (
        <Spinner />
      ) : students.length === 0 ? (
        <EmptyState title="No active students" description="This class section has no active students." />
      ) : (
        <Card
          title={`Mark Attendance (${students.length} students)`}
          subtitle={alreadyMarked ? "Existing marks loaded for this date — editing will update them." : "No attendance marked for this date yet — defaulting to Present."}
          action={
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              <Button type="button" size="sm" variant="outline" onClick={markAllPresent}>
                Mark all Present
              </Button>
              <Button type="button" size="sm" variant="primary" isLoading={isSaving} onClick={handleSave}>
                Save Attendance
              </Button>
            </div>
          }
        >
          {savedCounts && (
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.9rem" }}>
              <strong style={{ fontSize: "0.85rem" }}>Saved:</strong>
              <Badge tone="success">Present: {savedCounts.PRESENT}</Badge>
              <Badge tone="danger">Absent: {savedCounts.ABSENT}</Badge>
              <Badge tone="warning">Late: {savedCounts.LATE}</Badge>
              <Badge tone="info">Leave: {savedCounts.LEAVE}</Badge>
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            {students.map((s) => {
              const current = statuses[s.id] ?? "PRESENT";
              return (
                <div
                  key={s.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.75rem",
                    flexWrap: "wrap",
                    padding: "0.6rem 0.75rem",
                    border: "1px solid var(--erp-border)",
                    borderRadius: "var(--erp-radius-md)",
                  }}
                >
                  <div style={{ minWidth: "160px" }}>
                    <strong>{s.rollNo ? `${s.rollNo}. ` : ""}{s.name}</strong>
                    <div style={{ fontSize: "0.78rem", color: "var(--erp-text-muted)" }}>{s.admissionNo}</div>
                  </div>
                  <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                    {STATUS_OPTIONS.map((opt) => (
                      <Button
                        key={opt.value}
                        type="button"
                        size="sm"
                        variant={current === opt.value ? "primary" : "outline"}
                        onClick={() => {
                          setStatuses((prev) => ({ ...prev, [s.id]: opt.value }));
                          setSavedCounts(null);
                        }}
                      >
                        {opt.label}
                      </Button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
};

export default MarkAttendanceSection;
