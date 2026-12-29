import { useMemo, useState } from "react";
import { Badge, Button, Card, EmptyState, Input, Select, Spinner, StatCard, Table } from "../../../../../components/ui";
import type { TableColumn } from "../../../../../components/ui";
import { useGetClassSectionsQuery } from "../../../../../store/api/classSections.api";
import { useGetFeeDefaultersQuery } from "../../../../../store/api/fees.api";
import { useGetPublicWebsiteDataQuery } from "../../../../../store/api/cms.api";
import { useAppSelector } from "../../../../../store/store";
import { classLabel, fmtDate, inr } from "../feeUtils";
import { printDefaultersReport } from "./defaultersPrint";
import styles from "../Fees.module.css";
import ExportButton from "../../../../../components/shared/ExportButton";
import { useCan } from "../../../../../store/permissions";

type Defaulter = {
  studentId: number;
  studentName: string;
  admissionNo: string;
  rollNo: string;
  classSectionId: number;
  classSection: string;
  contactNumber: string | null;
  fatherName?: string | null;
  overdueMonths?: string[];
  overdueChargesCount: number;
  totalDue: number;
  overdueAmount?: number;
  isOverdue?: boolean;
  oldestDueDate: string | null;
  daysOverdue: number;
};

// Students with unpaid fees (late fees included, from the configured rule). "All dues" lists
// every unpaid bill, including bills not yet past their due date; "Only overdue" lists the
// defaulters. "Collect" jumps to the payment desk with the student selected.
const DefaultersTab = ({ onCollect }: { onCollect?: (studentId: number) => void }) => {
  const { data: classSections } = useGetClassSectionsQuery();
  const can = useCan();
  const [classId, setClassId] = useState("");
  const [search, setSearch] = useState("");
  const [minDays, setMinDays] = useState("");
  const [minAmount, setMinAmount] = useState("");
  const [show, setShow] = useState<"all" | "overdue">("all");
  const { data, isLoading, isError, refetch } = useGetFeeDefaultersQuery({
    ...(classId ? { classSectionId: Number(classId) } : {}),
    ...(show === "all" ? { scope: "all" as const } : {}),
  });
  const { data: site } = useGetPublicWebsiteDataQuery();
  const me = useAppSelector((s) => s.auth.user);

  const rows: Defaulter[] = useMemo(() => {
    const q = search.toLowerCase().trim();
    const minAmt = minAmount.trim() ? Number(minAmount) : 0;
    return ((data ?? []) as Defaulter[])
      .filter((d) => d.totalDue > 0)
      .filter((d) => !q || d.studentName.toLowerCase().includes(q) || d.admissionNo.toLowerCase().includes(q))
      .filter((d) => !minDays || (d.isOverdue !== false && d.daysOverdue >= Number(minDays)))
      .filter((d) => !minAmt || !Number.isFinite(minAmt) || d.totalDue >= minAmt)
      .sort((a, b) => b.totalDue - a.totalDue);
  }, [data, search, minDays, minAmount]);

  const total = rows.reduce((s, r) => s + r.totalDue, 0);
  const overdueRows = rows.filter((r) => r.isOverdue !== false);

  // Printed list: letterhead (Website settings), the filters in use, class-wise table.
  const printList = () => {
    const cls = classSections?.find((c) => c.id === Number(classId));
    const filters = [
      show === "all" ? "All unpaid fees" : "Only overdue",
      cls ? `Class ${classLabel(cls)}` : "All classes",
      minDays ? `Overdue ${minDays}+ days` : "Any overdue period",
      ...(minAmount.trim() && Number(minAmount) > 0 ? [`Due ${inr(Number(minAmount))}+`] : []),
      ...(search.trim() ? [`Search "${search.trim()}"`] : []),
    ];
    printDefaultersReport(rows, { school: site?.settings, filters, preparedBy: me?.name ?? null, allDues: show === "all" });
  };

  const columns: TableColumn<Defaulter>[] = [
    {
      key: "student",
      label: "Student",
      render: (d) => (
        <div>
          <div className={styles.itemTitle}>{d.studentName}</div>
          <div className={styles.muted}>
            Adm {d.admissionNo} · Roll {d.rollNo}
          </div>
        </div>
      ),
    },
    { key: "classSection", label: "Class" },
    { key: "contactNumber", label: "Contact", render: (d) => d.contactNumber ?? "—" },
    { key: "months", label: "Months", render: (d) => (d.overdueMonths?.length ? d.overdueMonths.join(", ") : "—") },
    {
      key: "daysOverdue",
      label: "Status",
      render: (d) =>
        d.isOverdue === false ? (
          <div>
            <Badge tone="info">Not due yet</Badge>
            <div className={styles.muted}>Due {fmtDate(d.oldestDueDate)}</div>
          </div>
        ) : (
          <div>
            <Badge tone={d.daysOverdue > 60 ? "danger" : d.daysOverdue > 30 ? "warning" : "info"}>{d.daysOverdue} days overdue</Badge>
            <div className={styles.muted}>Since {fmtDate(d.oldestDueDate)}</div>
          </div>
        ),
    },
    { key: "totalDue", label: "Amount due", render: (d) => <span className={`${styles.danger} ${styles.strong}`}>{inr(d.totalDue)}</span> },
    {
      key: "actions",
      label: "",
      render: (d) =>
        onCollect ? (
          <Button size="sm" onClick={() => onCollect(d.studentId)}>
            Collect
          </Button>
        ) : null,
    },
  ];

  return (
    <div className={styles.section}>
      <div className={styles.statsGrid}>
        <StatCard label={show === "all" ? "Students with dues" : "Students overdue"} value={rows.length} />
        <StatCard label={show === "all" ? "Total due" : "Total overdue amount"} value={inr(total)} />
        <StatCard label="Past due date" value={overdueRows.length} />
      </div>

      <Card
        title={show === "all" ? "Fee dues" : "Fee defaulters"}
        subtitle={show === "all" ? "Every student with unpaid fees, including bills not yet due" : "Students with fees past the due date, including late fees"}
        action={
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <Button size="sm" variant="outline" onClick={printList} disabled={rows.length === 0}>
              Print list
            </Button>
            {can("exports.fees") && <ExportButton path="fee-dues" params={{ classSectionId: classId || undefined, scope: show === "all" ? "all" : undefined }} label="Excel" disabled={rows.length === 0} />}
          </div>
        }
      >
        <div className={styles.filters}>
          <Select
            label="Show"
            value={show}
            onChange={(e) => setShow(e.target.value as "all" | "overdue")}
            options={[
              { label: "All dues", value: "all" },
              { label: "Only overdue (past due date)", value: "overdue" },
            ]}
          />
          <Select
            label="Class"
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
            options={[{ label: "All classes", value: "" }, ...(classSections ?? []).map((cs) => ({ label: classLabel(cs), value: String(cs.id) }))]}
          />
          <Select
            label="Overdue for at least"
            value={minDays}
            onChange={(e) => setMinDays(e.target.value)}
            options={[
              { label: "Any time", value: "" },
              { label: "15 days", value: "15" },
              { label: "30 days", value: "30" },
              { label: "60 days", value: "60" },
              { label: "90 days", value: "90" },
            ]}
          />
          <Input
            label="Min due (₹)"
            type="number"
            min={0}
            value={minAmount}
            onChange={(e) => setMinAmount(e.target.value)}
            placeholder="e.g. 5000"
          />
          <div className={styles.wide}>
            <Input label="Search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Student name or admission no…" />
          </div>
        </div>
        {isLoading ? (
          <Spinner />
        ) : isError ? (
          <EmptyState title="Couldn't load defaulters" action={<Button variant="outline" onClick={() => refetch()}>Retry</Button>} />
        ) : (
          <Table columns={columns} data={rows} keyField="studentId" mobilePrimary="student" stackBelow={900} emptyMessage={show === "all" ? "No unpaid fees." : "No fees past their due date yet. Choose \"All dues\" to see bills not yet due."} />
        )}
      </Card>
    </div>
  );
};

export default DefaultersTab;
