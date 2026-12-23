// One-time load of the school's real data (students, classes, fee structure, transport
// villages and routes, previous dues) from docs/data/seed-review/seed-data.json, through the
// app's own functions so every record is made exactly as the app makes it.
//
// Usage (from the backend folder), always against a named database:
//   DATABASE_URL=postgresql://…/dreamproj_seed npx ts-node scripts/seed-real-data.ts --db=dreamproj_seed --wipe-demo ../docs/data/seed-review/seed-data.json
//
//   --db=<name>   required; must match the database in DATABASE_URL (guards against the wrong target)
//   --wipe-demo   first removes the demo data (see DEMO_TABLES); keeps settings, website content,
//                 the session, and the Super Admin login
//   --logo=<file> uploads the school logo to Cloudinary and sets it (leave out on local test runs)
import fs from "fs";
import { prisma } from "../src/config/prisma";
import { createStudent } from "../src/modules/students/service";
import { createVillage, assignStudentTransport } from "../src/modules/transport/transportVillageService";
import { createTransportRoute } from "../src/modules/transport/service";
import { createFeeStructureWithItems } from "../src/modules/fees/feeStructureService";
import { syncMonthInvoice } from "../src/modules/fees/billingService";
import { uploadBufferToCloudinary } from "../src/config/cloudinary";

// ---- Decisions (from the school, 23 Dec 2026) ----------------------------------------------
const BILLING_FROM = "2027-01"; // this system bills from January 2027; earlier months = previous dues
const PREV_DUES_MONTH = { month: 12, year: 2026 }; // "Total dues till Dec" sit on December's bill
const PREV_DUES_DUE_DATE = new Date(Date.UTC(2027, 0, 10)); // due with the January bill
const TRANSPORT_START = new Date(Date.UTC(2027, 0, 1));
const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

// School details printed on the letterhead and every demand bill (given by the school).
const SCHOOL = {
  schoolName: "R.R.S. International School",
  address: "Kudra–Parsautha Road, Bhunrwa, Kudra, Kaimur, Bihar 821114",
  phone: "062021 28821",
  email: "rrsintschool@gmail.com",
  officeHours: "Monday–Saturday, 8:00 AM – 1:30 PM (Sunday closed)",
  schoolCode: "10311102102", // UDISE code
  establishedYear: 2019,
  principalName: "VP Anand",
  // Not given by the school yet: left blank rather than keep the demo "CBSE / CBSE-2130892".
  boardName: "",
  affiliationNo: "",
};

// Fee structure 2026-27 (photo of the handwritten sheet). Exam fee is paid in two equal
// instalments, September and February; the annual charge in April.
const FEES: Record<string, { tuition: number; examInstalment: number; annual: number }> = {
  NUR: { tuition: 600, examInstalment: 500, annual: 1000 },
  LKG: { tuition: 600, examInstalment: 500, annual: 1000 },
  UKG: { tuition: 650, examInstalment: 550, annual: 1100 },
  I: { tuition: 700, examInstalment: 550, annual: 1100 },
  II: { tuition: 700, examInstalment: 550, annual: 1100 },
  III: { tuition: 750, examInstalment: 550, annual: 1100 },
  IV: { tuition: 750, examInstalment: 550, annual: 1100 },
  V: { tuition: 800, examInstalment: 550, annual: 1100 },
  VI: { tuition: 850, examInstalment: 550, annual: 1100 },
  VII: { tuition: 900, examInstalment: 550, annual: 1100 },
  VIII: { tuition: 1000, examInstalment: 550, annual: 1100 },
  IX: { tuition: 1300, examInstalment: 650, annual: 1100 },
  X: { tuition: 1500, examInstalment: 650, annual: 1100 },
};

// Demo data removed by --wipe-demo. Everything else (settings, website content, the academic
// session, account categories, leave types, salary components, assessment schemes, fee heads)
// is kept. Users other than the Super Admin are deleted after these tables are emptied.
const DEMO_TABLES = [
  "Attendance", "ExamResultAudit", "ExamResult", "ExamSubject", "AssessmentAudit", "AssessmentMark", "PeriodicAdjustment",
  "TermRemark", "ExamStudentRemark", "ResultPublication", "Exam", "HomeworkSubmission", "Assignment", "Notification",
  "PushSubscription", "TimetableSlot", "TeacherSubject", "Subject", "LeaveRequest", "StudentCertificate", "StudentDocument",
  "StudentHealth", "HealthCheckup", "Vaccination", "DataConsent", "DataRequest", "PasswordReset", "AdmissionEvent",
  "AdmissionFile", "AdmissionApplication", "AdmissionInquiry", "PaymentAllocation", "AdvancePayment", "Refund", "Payment",
  "FeeAdjustment", "InvoiceItem", "DueDateAuditLog", "Invoice", "FeeCharge", "StudentConcession", "StudentFeeAssignment",
  "FeeStructureItem", "FeeStructure", "FeePayment", "FeeAuditLog", "LateFeeRule", "VillageFeeHistory",
  "StudentTransportAssignment", "TransportVillage", "Vehicle", "TransportRoute", "StudentEnrollment", "Student",
  "ConstructionAuditLog", "ConstructionExpense", "ConstructionProject", "InventoryMovement", "InventoryDocLine",
  "InventoryDoc", "InventoryItem", "Payslip", "PayrollRun", "SalaryHold", "StaffSalary", "StaffAttendance", "Substitution",
  "teachers", "Notice", "CalendarEvent", "AccountEntry", "ClassSection",
];

const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}`));
const dataPath = args.find((a) => !a.startsWith("--"));

const log = (...m: unknown[]) => console.log(...m);

const wipeDemo = async () => {
  // Refuse if emptying these tables would cascade into a table we keep.
  const fks: Array<{ child: string; parent: string }> = await prisma.$queryRawUnsafe(`
    SELECT cl.relname AS child, pl.relname AS parent
    FROM pg_constraint c JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_class pl ON pl.oid = c.confrelid
    JOIN pg_namespace n ON n.oid = cl.relnamespace
    WHERE c.contype = 'f' AND n.nspname = 'public'`);
  const wiped = new Set(DEMO_TABLES);
  const leaks = fks.filter((f) => wiped.has(f.parent) && !wiped.has(f.child));
  if (leaks.length) throw new Error(`Wipe would reach kept tables: ${leaks.map((l) => `${l.child} -> ${l.parent}`).join(", ")}`);

  await prisma.$transaction(async (tx: any) => {
    await tx.$executeRawUnsafe(`TRUNCATE ${DEMO_TABLES.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY`);
    const { count } = await tx.user.deleteMany({ where: { role: { not: "SUPER_ADMIN" } } });
    log(`  demo data removed (${DEMO_TABLES.length} tables), ${count} demo logins deleted`);
  });
};

const main = async () => {
  const url = process.env.DATABASE_URL ?? "";
  const dbName = url.split("/").pop()?.split("?")[0];
  const host = url.split("@").pop()?.split("/")[0];
  const wanted = flag("db")?.split("=")[1];
  log(`Target database: ${dbName} on ${host}`);
  if (!wanted || wanted !== dbName) throw new Error(`Pass --db=${dbName} to confirm the target database`);
  if (!dataPath) throw new Error("Pass the path to seed-data.json");
  const data = JSON.parse(fs.readFileSync(dataPath, "utf8"));

  const session = await prisma.academicSession.findFirst({ where: { isCurrent: true } });
  if (!session) throw new Error("No current academic session");
  log(`Session: ${session.name}`);

  if (flag("wipe-demo")) await wipeDemo();

  const logoFile = flag("logo")?.split("=").slice(1).join("=");
  const logoUrl = logoFile ? (await uploadBufferToCloudinary(fs.readFileSync(logoFile), "school_erp/branding", "image", true)).secure_url : undefined;
  await prisma.websiteSetting.update({ where: { id: 1 }, data: { ...SCHOOL, ...(logoUrl ? { logoUrl } : {}) } });
  log(`  school details updated${logoUrl ? " and logo uploaded" : " (logo not changed)"}`);
  if ((await prisma.student.count()) > 0) throw new Error("Students already exist. Run with --wipe-demo on a database that only has demo data.");

  // Classes
  const classId = new Map<string, number>();
  for (const c of data.classes) {
    const cs = await prisma.classSection.create({ data: { sessionId: session.id, className: c.className, section: c.section } });
    classId.set(`${c.className}|${c.section}`, cs.id);
  }
  log(`  ${classId.size} class sections`);

  // Fee heads: the four the structure uses, plus Previous Dues. The demo Computer Fee goes.
  const head = async (code: string, name: string, isRecurring: boolean, description: string) =>
    (await prisma.feeHead.findUnique({ where: { code } })) ??
    prisma.feeHead.create({ data: { code, name, isRecurring, allowPartialPayment: true, description } });
  const tuition = await head("TUITION", "Tuition Fee", true, "Monthly tuition");
  const exam = await head("EXAM", "Examination Fee", false, "Two instalments: September and February");
  const annual = await head("ANNUAL", "Annual Charges", false, "Charged in April");
  await head("TRANSPORT", "Transport Fee", true, "Village-based student transportation fee");
  const prevDues = await head("PREV_DUES", "Previous Dues", false, "Dues carried in from the old fee records");
  await prisma.feeHead.deleteMany({ where: { code: "COMPUTER" } });

  // Fee structure per class section
  for (const c of data.classes) {
    const f = FEES[c.className];
    if (!f) throw new Error(`No fee structure for ${c.className}`);
    await createFeeStructureWithItems({
      sessionId: session.id,
      classSectionId: classId.get(`${c.className}|${c.section}`)!,
      name: `${c.className} ${c.section} · ${session.name}`,
      items: [
        { feeHeadId: tuition.id, amount: f.tuition, frequency: "MONTHLY" as any, applicableMonths: ALL_MONTHS },
        { feeHeadId: exam.id, amount: f.examInstalment, frequency: "ONE_TIME" as any, applicableMonths: [9, 2] },
        { feeHeadId: annual.id, amount: f.annual, frequency: "ANNUAL" as any, applicableMonths: [4] },
      ],
    });
  }
  log(`  fee structures for ${data.classes.length} class sections`);

  // Transport villages and routes
  const villageId = new Map<string, number>();
  for (const v of data.villages) villageId.set(v.name, (await createVillage({ name: v.name, monthlyFee: v.monthlyFee })).id);
  const routeId = new Map<string, number>();
  for (const r of data.routes) routeId.set(r.code, (await createTransportRoute({ routeName: r.name })).id);
  log(`  ${villageId.size} villages, ${routeId.size} routes`);

  await prisma.feeBillingSetting.upsert({
    where: { id: 1 },
    create: { id: 1, billingFrom: BILLING_FROM },
    update: { billingFrom: BILLING_FROM },
  });

  // Students (login + enrolment via createStudent), route, transport, previous dues
  let made = 0, onBus = 0, withDues = 0, duesTotal = 0;
  const failed: string[] = [];
  for (const s of data.students) {
    try {
      const student = await createStudent({
        name: s.name,
        rollNo: s.rollNo,
        classSectionId: classId.get(`${s.className}|${s.section}`)!,
        admissionNo: s.regNo,
        ...(s.dob ? { dob: new Date(s.dob) } : {}),
        ...(s.admissionDate ? { admissionDate: new Date(s.admissionDate) } : {}),
        ...(s.gender ? { gender: s.gender } : {}),
        ...(s.fatherName ? { fatherName: s.fatherName } : {}),
        ...(s.fatherContact ? { fatherContact: s.fatherContact } : {}),
        ...(s.motherName ? { motherName: s.motherName } : {}),
        ...(s.aadharNumber ? { aadharNumber: s.aadharNumber } : {}),
        ...(s.apaarId ? { apaarId: s.apaarId } : {}),
        ...(s.category ? { category: s.category } : {}),
        ...(s.address ? { address: s.address } : {}),
      });
      made++;
      if (s.route && routeId.has(s.route)) await prisma.student.update({ where: { id: student.id }, data: { transportRouteId: routeId.get(s.route) } });
      if (s.village) {
        const vid = villageId.get(s.village);
        if (!vid) throw new Error(`village ${s.village} missing`);
        await assignStudentTransport({ studentId: student.id, villageId: vid, startDate: TRANSPORT_START });
        onBus++;
      }
      const owed = Number(data.previousDues[s.regNo] ?? 0);
      if (owed > 0) {
        await prisma.$transaction(async (tx: any) => {
          await tx.feeCharge.create({
            data: {
              studentId: student.id,
              feeHeadId: prevDues.id,
              sessionId: session.id,
              billingMonth: PREV_DUES_MONTH.month,
              billingYear: PREV_DUES_MONTH.year,
              dueDate: PREV_DUES_DUE_DATE,
              baseAmount: owed,
              netAmount: owed,
              status: "UNPAID",
            },
          });
          await syncMonthInvoice(tx, student, session.id, PREV_DUES_MONTH.month, PREV_DUES_MONTH.year);
        });
        withDues++;
        duesTotal += owed;
      }
    } catch (e: any) {
      failed.push(`${s.regNo} ${s.name}: ${e.message}`);
    }
  }
  log(`  ${made} students (${onBus} on the bus), previous dues for ${withDues} totalling Rs ${duesTotal}`);
  if (failed.length) {
    log(`  ${failed.length} FAILED:`);
    failed.forEach((f) => log(`    ${f}`));
    process.exitCode = 1;
  }
};

main()
  .catch((e) => {
    console.error("Seed stopped:", e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
