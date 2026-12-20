import { useState } from "react";
import { PageHeader } from "../../../../components/ui";
import PayrollRuns from "./PayrollRuns";
import { PayrollHeld, PayrollSalaries } from "./PayrollSalaries";
import PayrollSettings from "./PayrollSettings";
import tabStyles from "../Attendance/AdminAttendancePage.module.css";
import s from "./Payroll.module.css";

// Payroll (Super Admin): monthly payroll, salaries, held salary, rules.
const TABS = [
  { key: "runs", label: "Monthly payroll" },
  { key: "salaries", label: "Salaries" },
  { key: "held", label: "Held salary" },
  { key: "settings", label: "Rules & settings" },
] as const;

const PayrollPage = () => {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("runs");
  return (
    <div className={s.page}>
      <PageHeader title="Payroll" subtitle="Salaries from the staff register, approved leave and your rules" />
      <div className={tabStyles.tabs} role="tablist">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={[tabStyles.tab, tab === t.key ? tabStyles.tabActive : ""].join(" ")} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "runs" && <PayrollRuns />}
      {tab === "salaries" && <PayrollSalaries />}
      {tab === "held" && <PayrollHeld />}
      {tab === "settings" && <PayrollSettings />}
    </div>
  );
};

export default PayrollPage;
