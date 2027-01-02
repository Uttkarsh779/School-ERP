import { useEffect, useMemo, useState } from "react";
import { EmptyState, Modal, Select, Spinner } from "../../../../components/ui";
import { useGetExamSubjectsQuery } from "../../../../store/api/examPlan.api";
import { useGetStudentsQuery } from "../../../../store/api/students.api";
import MarksEntry from "../../teacher/Exams/MarksEntry";
import { classLabelOf } from "./examStatus";

interface AdminMarksModalProps {
  exam: IExam;
  onClose: () => void;
}

/** Lets Super Admin / Admin / Principal enter or edit exam marks when a teacher is unavailable. */
const AdminMarksModal = ({ exam, onClose }: AdminMarksModalProps) => {
  const { data: examSubjects, isLoading: loadingSubjects } = useGetExamSubjectsQuery(exam.id, {
    refetchOnMountOrArgChange: true,
  });
  const { data: studentsRaw, isLoading: loadingStudents } = useGetStudentsQuery({ classSectionId: exam.classSectionId });

  const paperSubjects = useMemo(
    () => (examSubjects ?? []).filter((s) => s.maxMarks !== null),
    [examSubjects]
  );

  const [subjectId, setSubjectId] = useState<string>("");

  useEffect(() => {
    if (!subjectId && paperSubjects.length > 0) {
      setSubjectId(String(paperSubjects[0].subjectId));
    }
  }, [paperSubjects, subjectId]);

  const students = useMemo(
    () =>
      (studentsRaw ?? [])
        .filter((s) => s.isActive !== false)
        .map((s) => ({ id: s.id, name: s.name, rollNo: s.rollNo ?? "" }))
        .sort((a, b) => a.rollNo.localeCompare(b.rollNo, undefined, { numeric: true })),
    [studentsRaw]
  );

  const selectedSubject = paperSubjects.find((s) => String(s.subjectId) === subjectId);

  return (
    <Modal title={`Enter marks — ${exam.name} (${classLabelOf(exam)})`} onClose={onClose} size="xl">
      {loadingSubjects || loadingStudents ? (
        <Spinner />
      ) : paperSubjects.length === 0 ? (
        <EmptyState
          title="No subjects configured for this exam"
          description="Set max marks for at least one subject in More → Max marks first."
        />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <div style={{ maxWidth: "320px" }}>
            <Select
              label="Subject"
              options={paperSubjects.map((s) => ({
                value: String(s.subjectId),
                label: `${s.name} (Max ${s.maxMarks})`,
              }))}
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
            />
          </div>
          {selectedSubject && (
            <MarksEntry
              key={selectedSubject.subjectId}
              exam={exam}
              subject={{ id: selectedSubject.subjectId, name: selectedSubject.name }}
              students={students}
              coordinator
              onDone={onClose}
            />
          )}
        </div>
      )}
    </Modal>
  );
};

export default AdminMarksModal;
