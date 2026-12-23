// Loads staff from the Google Form responses (CSV downloaded from the response sheet), through
// the app's own createStaff/parseStaffDetails, so every record is made exactly as the Staff page
// makes it: an EMP-0001 style code, the login role from the designation, and the app's default
// password (Staff@12345) for those who sign in. Questions: docs/staff-google-form.md.
//
// Usage (from the backend folder):
//   npx ts-node --transpile-only scripts/import-staff.ts <responses.csv> --db=<database>            check only, writes nothing
//   npx ts-node --transpile-only scripts/import-staff.ts <responses.csv> --db=<database> --commit   add the staff
//
//   --db=<name>  required; must match the database in DATABASE_URL (guards against the wrong target)
//   --commit     actually add them. Without it the script only reports what it would do.
//
// Safe to run again: anyone whose email or mobile is already in the system is skipped. If one
// person sent the form twice (same mobile), the latest answer is used. If any row has a problem,
// nothing is added until it is fixed in the CSV.
import fs from "fs";
import { parse } from "csv-parse/sync";
import { prisma } from "../src/config/prisma";
import { createStaff, isAccountRequiredRole } from "../src/modules/staff/service";
import { parseStaffDetails } from "../src/modules/staff/details";
import { hashPassword } from "../src/utils/password";

const DEFAULT_PASSWORD = "Staff@12345"; // same as a staff member added on the Staff page

// Form answer -> designation (Staff.staffCategory). Login role follows the designation.
const ROLE: Record<string, string> = {
  "principal": "PRINCIPAL",
  "vice principal": "VICE_PRINCIPAL",
  "coordinator": "COORDINATOR",
  "teacher": "TEACHER",
  "office staff": "OFFICE_STAFF",
  "accountant": "ACCOUNTANT",
  "driver": "DRIVER",
  "guard / security": "SECURITY_STAFF",
  "cleaning staff": "CLEANING_STAFF",
  "helper / support staff": "SUPPORT_STAFF",
  "other": "OTHER",
};
const GENDER: Record<string, string> = { male: "MALE", female: "FEMALE", other: "OTHER" };

// Columns are found by words in the question title (and must not contain the "not" words),
// so small wording changes don't break it.
const COLUMNS: Record<string, { has: string; not?: string[] }> = {
  timestamp: { has: "timestamp" },
  name: { has: "full name", not: ["emergency", "father"] },
  mobile: { has: "mobile", not: ["emergency"] },
  email: { has: "email" },
  gender: { has: "gender" },
  dob: { has: "date of birth" },
  role: { has: "role" },
  qualification: { has: "qualification" },
  joining: { has: "joining" },
  father: { has: "father" },
  address: { has: "address", not: ["email"] },
  emergencyName: { has: "emergency contact name" },
  emergencyPhone: { has: "emergency contact mobile" },
  blood: { has: "blood group" },
};

const flag = (name: string) => process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const csvPath = process.argv.slice(2).find((a) => !a.startsWith("--"));

// Google Sheets (India locale) exports dates as dd/mm/yyyy; also accept yyyy-mm-dd.
const isoDate = (v: string): string | null => {
  const t = v.trim();
  if (!t) return null;
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m && Number(m[2]) <= 12) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  throw new Error(`date "${t}" isn't dd/mm/yyyy`);
};
const mobile = (v: string): string | null => {
  let d = v.replace(/\D/g, "");
  if (!d) return null;
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (!/^[6-9]\d{9}$/.test(d)) throw new Error(`mobile "${v.trim()}" isn't a 10-digit number`);
  return d;
};
const stamp = (v: string) => {
  const m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})/);
  return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]).getTime() : 0;
};

const main = async () => {
  const url = process.env.DATABASE_URL ?? "";
  const dbName = url.split("/").pop()?.split("?")[0];
  const host = url.split("@").pop()?.split("/")[0]?.split(":")[0];
  console.log(`Target database: ${dbName} on ${host}`);
  if (flag("db")?.split("=")[1] !== dbName) throw new Error(`Pass --db=${dbName} to confirm the target database`);
  if (!csvPath) throw new Error("Pass the path to the responses CSV");
  const commit = !!flag("commit");

  const records: string[][] = parse(fs.readFileSync(csvPath, "utf8").replace(/^\uFEFF/, ""), { relax_column_count: true });
  const header = records[0].map((h) => h.trim().toLowerCase());
  const col: Record<string, number> = {};
  for (const [key, c] of Object.entries(COLUMNS)) col[key] = header.findIndex((h) => h.includes(c.has) && !(c.not ?? []).some((w) => h.includes(w)));
  const missing = ["name", "mobile", "role"].filter((k) => col[k] < 0);
  if (missing.length) throw new Error(`CSV has no column for: ${missing.join(", ")}. Headers: ${records[0].join(" | ")}`);
  const get = (row: string[], key: string) => (col[key] >= 0 ? (row[col[key]] ?? "").trim() : "");

  type Person = { line: number; name: string; email: string | null; mobile: string; category: string; body: Record<string, unknown>; qualification: string | null; at: number };
  const people = new Map<string, Person>(); // by mobile: a later answer replaces an earlier one
  const problems: string[] = [];
  const notes: string[] = [];

  records.slice(1).forEach((row, i) => {
    const line = i + 2;
    if (row.every((c) => !c.trim())) return;
    const name = get(row, "name").replace(/\s+/g, " ");
    try {
      if (!name) throw new Error("full name is empty");
      const mob = mobile(get(row, "mobile"));
      if (!mob) throw new Error("mobile number is empty");
      const roleAnswer = get(row, "role").toLowerCase();
      const category = ROLE[roleAnswer];
      if (!category) throw new Error(`role "${get(row, "role")}" isn't one of the form's options`);
      const email = get(row, "email").toLowerCase() || null;
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`email "${email}" doesn't look right`);
      if (!email && isAccountRequiredRole(category)) throw new Error(`a ${roleAnswer} signs in to the app, so an email is needed`);
      const g = get(row, "gender").toLowerCase();
      if (g && !GENDER[g]) throw new Error(`gender "${g}" isn't Male/Female/Other`);
      const blood = get(row, "blood").toUpperCase();
      const body: Record<string, unknown> = {
        gender: GENDER[g] ?? null,
        dob: isoDate(get(row, "dob")),
        joiningDate: isoDate(get(row, "joining")),
        fatherOrSpouseName: get(row, "father") || null,
        address: get(row, "address").replace(/\s+/g, " ") || null,
        emergencyContactName: get(row, "emergencyName") || null,
        emergencyContactPhone: mobile(get(row, "emergencyPhone")),
        bloodGroup: blood && !blood.startsWith("DON") ? blood : null,
      };
      parseStaffDetails(body); // same checks as the Staff page
      const p: Person = { line, name, email, mobile: mob, category, body, qualification: get(row, "qualification") || null, at: stamp(get(row, "timestamp")) };
      const prev = people.get(mob);
      if (prev) notes.push(`${name}: sent the form twice (rows ${prev.line} and ${line}); using the later one`);
      if (!prev || p.at >= prev.at) people.set(mob, p);
    } catch (e: any) {
      problems.push(`row ${line} (${name || "no name"}): ${e.message}`);
    }
  });

  // Same email used by two different people in the form.
  const byEmail = new Map<string, Person>();
  for (const p of people.values()) {
    if (!p.email) continue;
    const o = byEmail.get(p.email);
    if (o) problems.push(`rows ${o.line} and ${p.line}: ${o.name} and ${p.name} gave the same email ${p.email}`);
    byEmail.set(p.email, p);
  }

  // Already in the system (by email or mobile): skip, so the script can be run again safely.
  const existingUsers = await prisma.user.findMany({ where: { email: { in: [...byEmail.keys()] } }, select: { email: true } });
  const existingStaff = await prisma.staff.findMany({ where: { contact: { in: [...people.keys()] } }, select: { contact: true } });
  const taken = new Set([...existingUsers.map((u: any) => u.email.toLowerCase()), ...existingStaff.map((s: any) => s.contact)]);
  const toAdd = [...people.values()].filter((p) => {
    const skip = taken.has(p.mobile) || (p.email && taken.has(p.email));
    if (skip) notes.push(`${p.name}: already in the system (same email or mobile), skipped`);
    return !skip;
  });

  console.log(`\nForm rows: ${records.length - 1} · people: ${people.size} · to add: ${toAdd.length}`);
  const count: Record<string, number> = {};
  for (const p of toAdd) count[p.category] = (count[p.category] ?? 0) + 1;
  console.log("By role:", Object.entries(count).map(([k, n]) => `${k} ${n}`).join(", ") || "none");
  for (const p of toAdd) console.log(`  ${p.name.padEnd(28)} ${p.category.padEnd(15)} ${p.mobile}  ${p.email ?? "(no login)"}`);
  if (notes.length) console.log("\nNotes:\n  " + notes.join("\n  "));
  if (problems.length) {
    console.log(`\nFix these in the CSV first (nothing was added):\n  ${problems.join("\n  ")}`);
    process.exitCode = 1;
    return;
  }
  if (!commit) {
    console.log("\nCheck only: nothing was added. Run again with --commit to add them.");
    return;
  }

  const passwordHash = await hashPassword(DEFAULT_PASSWORD);
  let added = 0;
  for (const p of toAdd) {
    const staff = await createStaff({
      email: p.email ?? undefined,
      passwordHash,
      name: p.name,
      contact: p.mobile,
      qualifications: p.qualification ?? undefined,
      staffCategory: p.category,
      details: parseStaffDetails(p.body),
    });
    added++;
    console.log(`  added ${staff.employeeCode}  ${p.name}`);
  }
  console.log(`\nAdded ${added} staff. Those with a login sign in with their email and the password ${DEFAULT_PASSWORD}, then change it from Profile.`);
};

main()
  .catch((e) => {
    console.error("Stopped:", e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
