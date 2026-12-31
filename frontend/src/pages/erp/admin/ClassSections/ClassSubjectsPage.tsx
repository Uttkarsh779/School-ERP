import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "react-toastify";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  FormGrid,
  FormSection,
  Icon,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../../../components/ui";
import type { SelectOption, TableColumn } from "../../../../components/ui";
import { useGetClassSectionsQuery } from "../../../../store/api/classSections.api";
import { isTeachingStaff, useGetStaffListQuery } from "../../../../store/api/staff.api";
import {
  useAssignSubjectTeacherMutation,
  useCreateSubjectMutation,
  useDeleteSubjectMutation,
  useGetSubjectsQuery,
  useUnassignSubjectTeacherMutation,
  useUpdateSubjectMutation,
} from "../../../../store/api/subjects.api";

const getErrorMessage = (err: unknown, fallback: string) => {
  if (err && typeof err === "object" && "data" in err) {
    const data = (err as { data?: { message?: string } }).data;
    if (data?.message) return data.message;
  }
  return fallback;
};

const ClassSubjectsPage = () => {
  const { id } = useParams<{ id: string }>();
  const classSectionId = Number(id);
  const navigate = useNavigate();

  const { data: classSections } = useGetClassSectionsQuery();
  const { data: subjects, isLoading, isError } = useGetSubjectsQuery({ classSectionId }, { skip: !classSectionId });
  const { data: staffList } = useGetStaffListQuery();

  const [createSubject, { isLoading: isCreating }] = useCreateSubjectMutation();
  const [updateSubject, { isLoading: isUpdating }] = useUpdateSubjectMutation();
  const [deleteSubject, { isLoading: isDeleting }] = useDeleteSubjectMutation();
  const [assignTeacher] = useAssignSubjectTeacherMutation();
  const [unassignTeacher] = useUnassignSubjectTeacherMutation();

  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<ISubject | null>(null);
  const [editName, setEditName] = useState("");
  const [deleting, setDeleting] = useState<ISubject | null>(null);

  const cls = classSections?.find((c) => c.id === classSectionId);
  const classTitle = cls ? `${cls.className} - ${cls.section}` : `Class #${classSectionId}`;

  const staffOptions: SelectOption[] = [
    { label: "Unassigned", value: "" },
    ...(staffList ?? []).filter(isTeachingStaff).map((s) => ({ label: s.user?.name ?? s.user?.email ?? `Staff #${s.id}`, value: String(s.id) })),
  ];

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name || !classSectionId) return;
    try {
      await createSubject({ classSectionId, name }).unwrap();
      toast.success(`Added "${name}"`);
      setNewName("");
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't add subject"));
    }
  };

  const openEdit = (s: ISubject) => {
    setEditing(s);
    setEditName(s.name);
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editName.trim()) return;
    try {
      await updateSubject({ id: editing.id, name: editName.trim() }).unwrap();
      toast.success("Subject updated");
      setEditing(null);
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't update subject"));
    }
  };

  const handleTeacherChange = async (subject: ISubject, value: string) => {
    try {
      if (!value) {
        await unassignTeacher(subject.id).unwrap();
        toast.success(`Unassigned teacher from ${subject.name}`);
      } else {
        await assignTeacher({ subjectId: subject.id, staffId: Number(value) }).unwrap();
        toast.success(`Assigned teacher to ${subject.name}`);
      }
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't update teacher assignment"));
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await deleteSubject(deleting.id).unwrap();
      toast.success(`Deleted "${deleting.name}"`);
      setDeleting(null);
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't delete subject"));
      setDeleting(null);
    }
  };

  const columns: TableColumn<ISubject>[] = [
    { key: "name", label: "Subject", sortValue: (s) => s.name, render: (s) => <strong>{s.name}</strong> },
    {
      key: "teacher",
      label: "Assigned Teacher",
      render: (s) => {
        const assigned = s.teacherSubjects?.[0]?.staff;
        return (
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", maxWidth: "260px" }}>
            <Select
              key={`${s.id}-${assigned?.id ?? "none"}`}
              aria-label={`Teacher for ${s.name}`}
              options={staffOptions}
              value={assigned?.id ? String(assigned.id) : ""}
              onChange={(e) => handleTeacherChange(s, e.target.value)}
            />
          </div>
        );
      },
    },
    {
      key: "status",
      label: "Status",
      render: (s) =>
        s.teacherSubjects && s.teacherSubjects.length > 0 ? (
          <Badge tone="success">Teacher assigned</Badge>
        ) : (
          <Badge tone="neutral">Unassigned</Badge>
        ),
    },
    {
      key: "actions",
      label: "Actions",
      render: (s) => {
        const hasTeacher = Boolean(s.teacherSubjects && s.teacherSubjects.length > 0);
        return (
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <Button size="sm" variant="outline" onClick={() => openEdit(s)}>
              Edit
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={hasTeacher}
              title={hasTeacher ? "Unassign the teacher before deleting this subject" : "Delete subject"}
              onClick={() => setDeleting(s)}
            >
              Delete
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      <PageHeader
        title={`${classTitle} — Subjects`}
        subtitle="Add, rename, assign teachers, or delete subjects for this class section"
        actions={
          <Button variant="outline" icon={<Icon name="arrowLeft" size={16} />} onClick={() => navigate("/admin/class-sections")}>
            Back to Class Sections
          </Button>
        }
      />

      <Card title="Add Subject">
        <form onSubmit={handleAdd} style={{ display: "flex", gap: "0.75rem", alignItems: "flex-end", flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 240px", maxWidth: "360px" }}>
            <Input
              label="Subject Name"
              placeholder="e.g. Mathematics"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              required
            />
          </div>
          <Button type="submit" variant="primary" isLoading={isCreating} disabled={!newName.trim()}>
            + Add Subject
          </Button>
        </form>
      </Card>

      <Card title="Subjects List" subtitle="A subject cannot be deleted while a teacher is assigned to it, or while it is used in the timetable, exams, or homework.">
        {isLoading ? (
          <Spinner />
        ) : isError ? (
          <EmptyState title="Couldn't load subjects" description="Please try refreshing the page." />
        ) : !subjects || subjects.length === 0 ? (
          <EmptyState title="No subjects yet" description="Add the first subject for this class above." />
        ) : (
          <Table columns={columns} data={subjects} keyField="id" />
        )}
      </Card>

      {editing && (
        <Modal title={`Edit Subject — ${editing.name}`} onClose={() => setEditing(null)}>
          <form onSubmit={handleEditSave}>
            <FormSection title="Subject Details">
              <FormGrid>
                <Input
                  label="Subject Name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  required
                  style={{ gridColumn: "1 / -1" }}
                />
              </FormGrid>
            </FormSection>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem" }}>
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" isLoading={isUpdating} disabled={!editName.trim()}>
                Save
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {deleting && (
        <ConfirmDialog
          title="Delete Subject"
          message={`Delete "${deleting.name}" from ${classTitle}? This cannot be undone.`}
          confirmLabel="Delete"
          tone="danger"
          isLoading={isDeleting}
          onCancel={() => setDeleting(null)}
          onConfirm={handleDelete}
        />
      )}
    </div>
  );
};

export default ClassSubjectsPage;
