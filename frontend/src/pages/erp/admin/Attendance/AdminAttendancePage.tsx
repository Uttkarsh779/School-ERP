import { useState } from "react";
import { PageHeader } from "../../../../components/ui";
import DefaultersSection from "./DefaultersSection";
import MarkAttendanceSection from "./MarkAttendanceSection";
import MonthlyReportSection from "./MonthlyReportSection";
import styles from "./AdminAttendancePage.module.css";

type Tab = "mark" | "defaulters" | "monthly";

const AdminAttendancePage = () => {
  const [tab, setTab] = useState<Tab>("defaulters");

  return (
    <div className={styles.page}>
      <PageHeader
        title="Attendance"
        subtitle="Mark class attendance when a teacher is away, or review defaulters and monthly reports"
      />

      <div className={styles.tabs} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "defaulters"}
          className={[styles.tab, tab === "defaulters" ? styles.tabActive : ""].join(" ")}
          onClick={() => setTab("defaulters")}
        >
          Defaulters
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "monthly"}
          className={[styles.tab, tab === "monthly" ? styles.tabActive : ""].join(" ")}
          onClick={() => setTab("monthly")}
        >
          Monthly report
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "mark"}
          className={[styles.tab, tab === "mark" ? styles.tabActive : ""].join(" ")}
          onClick={() => setTab("mark")}
        >
          Mark attendance
        </button>
      </div>

      {tab === "defaulters" ? <DefaultersSection /> : tab === "monthly" ? <MonthlyReportSection /> : <MarkAttendanceSection />}
    </div>
  );
};

export default AdminAttendancePage;
