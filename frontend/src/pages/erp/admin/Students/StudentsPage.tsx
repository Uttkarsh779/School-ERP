import { useEffect, useState, useMemo, useRef } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Icon,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
  StatCard,
  Table,
} from "../../../../components/ui";
import type { SelectOption, TableColumn } from "../../../../components/ui";
import { useGetClassSectionsQuery } from "../../../../store/api/classSections.api";
import { useLazyGetNextAdmissionNoQuery, useCreateStudentMutation, useGetStudentsQuery, useSetStudentActiveMutation } from "../../../../store/api/students.api";
import type { CreateStudentInput } from "../../../../store/api/students.api";
import StudentFormFields from "./StudentFormFields";
import { emptyStudentFormValues, type StudentFormValues } from "./studentForm";
import BulkPhotoUploadModal from "./photos/BulkPhotoUploadModal";
import { useIdCards } from "../../../../components/shared/Print/useIdCards";
import styles from "./StudentsPage.module.css";
import { useCan } from "../../../../store/permissions";
import StudentExportsModal from "./StudentExportsModal";
import StudentListPrintModal from "./StudentListPrintModal";
import { classRank } from "../../../../components/shared/Print/studentListPrint";
import { useGetProfileRequestsQuery } from "../../../../store/api/studentEdit.api";
import ProfileRequestsPanel from "../../../../components/shared/ProfileRequests/ProfileRequestsPanel";

const StudentsPage = () => {
  const can = useCan();
  const navigate = useNavigate();
  const [isPhotoUploadOpen, setIsPhotoUploadOpen] = useState(false);
  const { printStudents } = useIdCards();
  const [classSectionId, setClassSectionId] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "INACTIVE">("ALL");
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isPrintListOpen, setIsPrintListOpen] = useState(false);
  const [isRequestsOpen, setIsRequestsOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<"print" | "more" | null>(null);
  const actionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      if (actionsRef.current && !actionsRef.current.contains(e.target as Node)) setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openMenu]);
  const { data: pendingRequests = [] } = useGetProfileRequestsQuery(undefined, { skip: !can("students.permissions") });

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [pendingDeactivate, setPendingDeactivate] = useState<IStudent | null>(null);

  const { data: classSections, isLoading: isLoadingSections } = useGetClassSectionsQuery();

  // Load all students by default when no classSectionId selected
  const {
    data: students,
    isLoading: isLoadingStudents,
    isFetching: isFetchingStudents,
    isError: isStudentsError,
  } = useGetStudentsQuery(classSectionId ? { classSectionId: Number(classSectionId) } : undefined);

  const [createStudent, { isLoading: isCreating }] = useCreateStudentMutation();
  const [setStudentActive] = useSetStudentActiveMutation();

  const {
    register,
    watch,
    handleSubmit,
    reset,
    getValues,
    setValue,
    formState: { errors },
  } = useForm<StudentFormValues>({ defaultValues: emptyStudentFormValues });
  const [fetchNextAdmissionNo] = useLazyGetNextAdmissionNoQuery();
  const [suggestedAdmissionNo, setSuggestedAdmissionNo] = useState("");

  useEffect(() => {
    if (isStudentsError) {
      toast.error("Failed to load students directory.");
    }
  }, [isStudentsError]);

  const classSectionOptions: SelectOption[] = (classSections ?? []).map((cs) => ({
    label: `${cs.className} - ${cs.section}`,
    value: cs.id,
  }));

  const openModal = () => {
    reset({ ...emptyStudentFormValues, classSectionId: classSectionId || "" });
    setSuggestedAdmissionNo("");
    setIsModalOpen(true);
    // Pre-fill the next admission number (always fresh: someone else may have just added one).
    // Never overwrite what the admin has already typed.
    fetchNextAdmissionNo(undefined, false)
      .unwrap()
      .then((next) => {
        if (next && !getValues("admissionNo")) {
          setValue("admissionNo", next, { shouldDirty: true });
          setSuggestedAdmissionNo(next);
        }
      })
      .catch(() => undefined);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    reset(emptyStudentFormValues);
  };

  const onSubmit = async (values: StudentFormValues) => {
    if (!values.classSectionId) {
      toast.error("Please select a class section.");
      return;
    }

    const payload: CreateStudentInput = {
      name: values.name,
      rollNo: values.rollNo,
      admissionNo: values.admissionNo,
      admissionDate: values.admissionDate || undefined,
      classSectionId: Number(values.classSectionId),
      dob: values.dob || undefined,
      gender: values.gender ? (values.gender as Gender) : undefined,
      bloodGroup: values.bloodGroup || undefined,
      fatherName: values.fatherName || undefined,
      fatherContact: values.fatherContact || undefined,
      motherName: values.motherName || undefined,
      motherContact: values.motherContact || undefined,
      aadharNumber: values.aadharNumber || undefined,
      apaarId: values.apaarId || undefined,
      category: values.category ? (values.category as StudentCategory) : undefined,
      address: values.address || undefined,
      contactNumber: values.contactNumber || undefined,
      nationality: values.nationality || undefined,
      previousSchool: values.previousSchool || undefined,
      houseId: values.houseId ? Number(values.houseId) : undefined,
      ...(values.usesTransport === "yes"
        ? {
            transportVillageId: values.transportVillageId ? Number(values.transportVillageId) : undefined,
            transportRouteId: values.transportRouteId ? Number(values.transportRouteId) : undefined,
            transportStartDate: values.transportStartDate || undefined,
            transportPolicy: (values.transportPolicy as "FULL_MONTH" | "PRORATED" | "NEXT_PERIOD") || "FULL_MONTH",
            transportOtherPlace: values.transportOtherPlace || undefined,
          }
        : {}),
    };

    try {
      await createStudent(payload).unwrap();
      const pwd = values.dob ? values.dob.split("-").reverse().join("") : values.admissionNo;
      toast.success(`Student created. Login: ${values.admissionNo} · Password: ${pwd}${values.dob ? " (date of birth)" : ""}`);
      closeModal();
    } catch {
      toast.error("Failed to create student. Please check the details and try again.");
    }
  };

  const setActive = async (studentId: number, nextActive: boolean) => {
    setTogglingId(studentId);
    try {
      await setStudentActive({ id: studentId, isActive: nextActive }).unwrap();
      toast.success(`Student ${nextActive ? "activated" : "deactivated"} successfully.`);
    } catch {
      toast.error("Failed to update student status.");
    } finally {
      setTogglingId(null);
    }
  };

  const handleToggleActive = (student: IStudent) => {
    if (student.isActive) {
      setPendingDeactivate(student);
    } else {
      setActive(student.id, true);
    }
  };

  // Client-side filtering across name, admissionNo, rollNo, fatherName, and status
  const filteredStudents = useMemo(() => {
    if (!students) return [];
    return students.filter((s) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesQuery =
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.admissionNo.toLowerCase().includes(q) ||
        s.rollNo.toString().toLowerCase().includes(q) ||
        (s.fatherName && s.fatherName.toLowerCase().includes(q));

      const matchesStatus =
        statusFilter === "ALL" ||
        (statusFilter === "ACTIVE" && s.isActive) ||
        (statusFilter === "INACTIVE" && !s.isActive);

      return matchesQuery && matchesStatus;
    });
  }, [students, searchQuery, statusFilter]);

  const activeCount = useMemo(() => students?.filter((s) => s.isActive).length || 0, [students]);

  const columns: TableColumn<IStudent>[] = [
    { key: "rollNo", label: "Roll No", width: "90px", sortValue: (s) => { const n = parseInt(s.rollNo, 10); return Number.isNaN(n) ? s.rollNo : n; } },
    {
      key: "name",
      label: "Student Name",
      sortValue: (s) => s.name,
      render: (s) => (
        <div>
          <Link to={`/admin/students/${s.id}`} className={styles.nameLink}>
            {s.name}
          </Link>
          {s.fatherName && <small className={styles.subText}>Father: {s.fatherName}</small>}
        </div>
      ),
    },
    { key: "admissionNo", label: "Reg No", sortValue: (s) => s.admissionNo },
    {
      key: "classSection",
      label: "Class & Section",
      // School order (NUR, LKG, UKG, I … X), then section, then roll number.
      sortValue: (s) =>
        s.classSection
          ? `${String(classRank(s.classSection.className) * 10).padStart(5, "0")} ${s.classSection.className} ${s.classSection.section} ${String(parseInt(s.rollNo, 10) || 0).padStart(4, "0")}`
          : null,
      render: (s) => (s.classSection ? `${s.classSection.className} - ${s.classSection.section}` : "Unassigned"),
    },
    {
      key: "contactNumber",
      label: "Contact",
      render: (s) => s.contactNumber || s.fatherContact || "—",
    },
    {
      key: "isActive",
      label: "Status",
      render: (s) => (
        <Badge tone={s.isActive ? "success" : "danger"}>{s.isActive ? "Active" : "Inactive"}</Badge>
      ),
    },
    {
      key: "actions",
      label: "Actions",
      render: (s) => (
        <div className={styles.rowActions}>
          <button type="button" className={styles.viewBtn} onClick={() => navigate(`/admin/students/${s.id}`)} aria-label={`View profile of ${s.name}`}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
            View profile
          </button>
          <button
            type="button"
            className={`${styles.toggleBtn} ${s.isActive ? styles.toggleDeactivate : styles.toggleActivate}`}
            disabled={togglingId === s.id}
            onClick={() => handleToggleActive(s)}
          >
            {togglingId === s.id ? "Saving…" : s.isActive ? "Deactivate" : "Activate"}
          </button>
        </div>
      ),
    },
  ];

  // ID cards for the students in the list as filtered (a class, a search), active ones only.
  const printIdCards = () => {
    const list = filteredStudents.filter((s) => s.isActive);
    if (list.length === 0) return void toast.info("No active students in the list to print.");
    if (!classSectionId && list.length > 60) return void toast.info("Pick a class first. Printing cards for the whole school at once is a lot of paper.");
    printStudents(list);
  };

  // What the printed list says it shows: the filters as they are on screen.
  const listFilterLabel = [
    classSectionId ? classSectionOptions.find((o) => String(o.value) === classSectionId)?.label ?? "One class" : "All classes",
    statusFilter === "ALL" ? "Active and left" : statusFilter === "ACTIVE" ? "Active only" : "Left only",
    searchQuery.trim() ? `search "${searchQuery.trim()}"` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={styles.section} style={{ marginTop: 0 }}>
      <PageHeader
        title="Student Directory & Roster"
        subtitle="View, search, and manage all student profiles across RRS Intl School"
        actions={
          <div ref={actionsRef} className={styles.actionsBar}>
            {can("certificates") && (
              <Button
                type="button"
                variant="outline"
                icon={<Icon name="fileText" />}
                onClick={() => {
                  setOpenMenu(null);
                  navigate("/admin/certificates");
                }}
              >
                Certificate register
              </Button>
            )}

            {(can("exports.students") || can("students.edit")) && (
              <div className={styles.menuWrap}>
                <Button
                  type="button"
                  variant="outline"
                  icon={<Icon name="printer" />}
                  onClick={() => setOpenMenu((m) => (m === "print" ? null : "print"))}
                  aria-expanded={openMenu === "print"}
                >
                  Print & Export <Icon name="chevronDown" size={14} />
                </Button>
                {openMenu === "print" && (
                  <div className={styles.menuPanel} role="menu">
                    {can("exports.students") && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          className={styles.menuItem}
                          disabled={!filteredStudents.length}
                          onClick={() => {
                            setOpenMenu(null);
                            setIsPrintListOpen(true);
                          }}
                        >
                          <Icon name="printer" size={16} />
                          <span>Print list</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className={styles.menuItem}
                          onClick={() => {
                            setOpenMenu(null);
                            setIsExportOpen(true);
                          }}
                        >
                          <Icon name="download" size={16} />
                          <span>Export</span>
                        </button>
                      </>
                    )}
                    {can("students.edit") && (
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.menuItem}
                        onClick={() => {
                          setOpenMenu(null);
                          printIdCards();
                        }}
                      >
                        <Icon name="printer" size={16} />
                        <span>Print ID cards</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {(can("students.edit") || can("owner") || can("students.permissions")) && (
              <div className={styles.menuWrap}>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setOpenMenu((m) => (m === "more" ? null : "more"))}
                  aria-expanded={openMenu === "more"}
                >
                  More{can("students.permissions") && pendingRequests.length ? ` (${pendingRequests.length})` : ""} <Icon name="chevronDown" size={14} />
                </Button>
                {openMenu === "more" && (
                  <div className={styles.menuPanel} role="menu">
                    {can("students.permissions") && (
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.menuItem}
                        onClick={() => {
                          setOpenMenu(null);
                          setIsRequestsOpen(true);
                        }}
                      >
                        <Icon name="bell" size={16} />
                        <span>Change requests{pendingRequests.length ? ` (${pendingRequests.length})` : ""}</span>
                      </button>
                    )}
                    {can("students.edit") && (
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.menuItem}
                        onClick={() => {
                          setOpenMenu(null);
                          setIsPhotoUploadOpen(true);
                        }}
                      >
                        <Icon name="upload" size={16} />
                        <span>Upload photos</span>
                      </button>
                    )}
                    {can("owner") && (
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.menuItem}
                        onClick={() => {
                          setOpenMenu(null);
                          navigate(`/admin/students/bulk-edit${classSectionId ? `?classSectionId=${classSectionId}` : ""}`);
                        }}
                      >
                        <Icon name="edit" size={16} />
                        <span>Bulk edit class</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {can("students.edit") && (
              <Button
                type="button"
                icon={<Icon name="plus" />}
                onClick={() => {
                  setOpenMenu(null);
                  openModal();
                }}
              >
                New Student
              </Button>
            )}
          </div>
        }
      />

      {/* Summary Stat Cards */}
      <div className={styles.statsGrid}>
        <StatCard label="Total Students Roster" value={students?.length || 0} />
        <StatCard label="Active Students" value={activeCount} />
        <StatCard label="Class Sections" value={classSections?.length || 0} />
      </div>

      {/* Roster Directory Card */}
      <Card title="School Student Directory">
        <div className={styles.controlsRow}>
          <Input
            label="Search Roster"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by student name, admission no, or roll no..."
          />

          <Select
            label="Filter by Class Section"
            options={[{ label: "All Class Sections", value: "" }, ...classSectionOptions]}
            placeholder={isLoadingSections ? "Loading class sections…" : "All Class Sections"}
            value={classSectionId}
            onChange={(event) => setClassSectionId(event.target.value)}
          />

          <Select
            label="Status Filter"
            options={[
              { label: "All Statuses", value: "ALL" },
              { label: "Active", value: "ACTIVE" },
              { label: "Inactive", value: "INACTIVE" },
            ]}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
          />
        </div>

        {isLoadingStudents || isFetchingStudents ? (
          <Spinner />
        ) : (
          <Table
            columns={columns}
            data={filteredStudents}
            keyField="id"
            emptyMessage="No students found matching your search criteria."
          />
        )}
      </Card>

      {isPhotoUploadOpen && <BulkPhotoUploadModal onClose={() => setIsPhotoUploadOpen(false)} />}

      {isModalOpen && (
        <Modal title="New Student Registration" onClose={closeModal}>
          <form onSubmit={handleSubmit(onSubmit)}>
            <StudentFormFields
              register={register}
              watch={watch}
              errors={errors}
              classSectionOptions={classSectionOptions}
              admissionNoHint={suggestedAdmissionNo ? `Next number, filled in for you. Change it if needed.` : undefined}
            />
            <div className={styles.formActions}>
              <Button type="button" variant="outline" onClick={closeModal}>
                Cancel
              </Button>
              <Button type="submit" isLoading={isCreating}>
                Create Student
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {pendingDeactivate && (
        <ConfirmDialog
          title="Deactivate student?"
          message={`${pendingDeactivate.name} (Roll No ${pendingDeactivate.rollNo}) will be marked inactive. You can reactivate this record any time.`}
          confirmLabel="Deactivate"
          tone="danger"
          isLoading={togglingId === pendingDeactivate.id}
          onCancel={() => setPendingDeactivate(null)}
          onConfirm={async () => {
            await setActive(pendingDeactivate.id, false);
            setPendingDeactivate(null);
          }}
        />
      )}
      {isRequestsOpen && (
        <Modal title="Students' change requests" size="lg" onClose={() => setIsRequestsOpen(false)}>
          <p style={{ margin: "0 0 0.9rem", fontSize: "0.88rem", color: "var(--erp-text-muted)" }}>
            Students who are allowed (Settings → Students) can ask to change their contact and family details. Approve to update the record, or reject with a reason.
          </p>
          <ProfileRequestsPanel />
        </Modal>
      )}
      {isPrintListOpen && (
        <StudentListPrintModal students={filteredStudents} filterLabel={listFilterLabel} onClose={() => setIsPrintListOpen(false)} />
      )}
      {isExportOpen && <StudentExportsModal status={statusFilter} onClose={() => setIsExportOpen(false)} />}
    </div>
  );
};

export default StudentsPage;
