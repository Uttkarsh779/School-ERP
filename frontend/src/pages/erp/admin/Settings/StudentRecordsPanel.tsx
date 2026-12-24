import { useState } from "react";
import { toast } from "react-toastify";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Input, Modal, Select, Spinner } from "../../../../components/ui";
import { useGetClassSectionsQuery } from "../../../../store/api/classSections.api";
import {
  useAssignHouseMutation,
  useCreateHouseMutation,
  useDeleteHouseMutation,
  useGetHousesQuery,
  useGetStudentEditPermissionsQuery,
  useGetTeacherEditPermissionsQuery,
  useGetTeacherOfferableFieldsQuery,
  useSetStudentEditPermissionMutation,
  useSetTeacherEditPermissionMutation,
  useUpdateHouseMutation,
  type House,
} from "../../../../store/api/studentEdit.api";
import { classRank } from "../../../../components/shared/Print/studentListPrint";
import { useCan } from "../../../../store/permissions";

const errMsg = (e: unknown, fallback: string) => (e as { data?: { message?: string } })?.data?.message ?? fallback;
const muted = { color: "var(--erp-text-muted)", fontSize: "0.86rem", lineHeight: 1.45 } as const;
const row = { display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" as const, padding: "0.6rem 0", borderTop: "1px solid var(--erp-border)" };
const swatch = (c: string | null) => ({ width: 18, height: 18, borderRadius: "50%", background: c || "#cbd5e1", border: "1px solid rgba(0,0,0,.15)", flex: "none" });

type Pending = { title: string; message: string; run: () => Promise<unknown> } | null;

// Settings → Students: school houses, and who besides the office may change student details.
const StudentRecordsPanel = () => {
  const can = useCan();
  const [confirm, setConfirm] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
    } catch (e) {
      toast.error(errMsg(e, "Couldn't save"));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      {can("houses.manage") && <HousesCard run={run} busy={busy} />}
      {can("students.permissions") && (
        <>
          <TeachersCard run={run} busy={busy} ask={setConfirm} />
          <StudentsCard run={run} busy={busy} ask={setConfirm} />
        </>
      )}
      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          message={confirm.message}
          confirmLabel="Yes, go ahead"
          isLoading={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => run(confirm.run, "Saved")}
        />
      )}
    </div>
  );
};

type Runner = (fn: () => Promise<unknown>, done: string) => Promise<void>;

const HousesCard = ({ run, busy }: { run: Runner; busy: boolean }) => {
  const { data: houses = [], isLoading } = useGetHousesQuery({ includeInactive: true });
  const { data: classes = [] } = useGetClassSectionsQuery();
  const [createHouse] = useCreateHouseMutation();
  const [updateHouse] = useUpdateHouseMutation();
  const [deleteHouse] = useDeleteHouseMutation();
  const [assignHouse] = useAssignHouseMutation();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<House | null>(null);
  const [form, setForm] = useState({ name: "", color: "#1565c0" });
  const [bulk, setBulk] = useState({ classSectionId: "", houseId: "", onlyWithoutHouse: true });

  const sortedClasses = [...classes].sort((a, b) => classRank(a.className) - classRank(b.className) || a.section.localeCompare(b.section));
  const active = houses.filter((h) => h.isActive);

  const save = () =>
    run(
      () => (editing ? updateHouse({ id: editing.id, name: form.name, color: form.color }).unwrap() : createHouse({ name: form.name, color: form.color }).unwrap()),
      editing ? "House saved" : "House added"
    ).then(() => {
      setAdding(false);
      setEditing(null);
    });

  const applyBulk = () =>
    run(async () => {
      const r = await assignHouse({ classSectionId: Number(bulk.classSectionId), houseId: bulk.houseId ? Number(bulk.houseId) : null, onlyWithoutHouse: bulk.onlyWithoutHouse }).unwrap();
      toast.info(`${r.updated} student(s) moved${r.unchanged ? `, ${r.unchanged} already there` : ""}`);
    }, "Houses updated");

  return (
    <Card
      title="Houses"
      subtitle="The school's houses. Each student can be in one; it shows on their profile and the printed student list."
      action={<Button size="sm" onClick={() => { setForm({ name: "", color: "#1565c0" }); setAdding(true); }}>+ Add house</Button>}
    >
      {isLoading ? (
        <Spinner />
      ) : !houses.length ? (
        <EmptyState title="No houses yet" description="Add the school's houses to start." />
      ) : (
        <div>
          {houses.map((h) => (
            <div key={h.id} style={row}>
              <span style={swatch(h.color)} />
              <strong style={{ minWidth: 140 }}>{h.name}</strong>
              <span style={muted}>{h.studentCount} student{h.studentCount === 1 ? "" : "s"}</span>
              {!h.isActive && <Badge tone="neutral">Inactive</Badge>}
              <span style={{ flex: 1 }} />
              <Button size="sm" variant="outline" onClick={() => { setForm({ name: h.name, color: h.color || "#1565c0" }); setEditing(h); }}>Edit</Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => updateHouse({ id: h.id, isActive: !h.isActive }).unwrap(), h.isActive ? "House made inactive" : "House made active")}>
                {h.isActive ? "Make inactive" : "Make active"}
              </Button>
              {h.studentCount === 0 && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => deleteHouse(h.id).unwrap(), "House deleted")}>Delete</Button>
              )}
            </div>
          ))}
        </div>
      )}

      <div style={{ marginTop: "1.1rem", padding: "0.9rem", border: "1px solid var(--erp-border)", borderRadius: 10, background: "var(--erp-surface-2, #f8fafc)" }}>
        <strong>Put a class into a house</strong>
        <p style={{ ...muted, margin: "0.2rem 0 0.7rem" }}>For one student, use Edit profile on their page instead.</p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "0.75rem", alignItems: "end" }}>
          <Select
            label="Class"
            value={bulk.classSectionId}
            onChange={(e) => setBulk({ ...bulk, classSectionId: e.target.value })}
            placeholder="Choose a class"
            options={sortedClasses.map((c) => ({ label: `${c.className} - ${c.section}`, value: String(c.id) }))}
          />
          <Select
            label="House"
            value={bulk.houseId}
            onChange={(e) => setBulk({ ...bulk, houseId: e.target.value })}
            options={[{ label: "No house (take them out)", value: "" }, ...active.map((h) => ({ label: h.name, value: String(h.id) }))]}
          />
          <label style={{ display: "inline-flex", gap: "0.45rem", alignItems: "center", fontSize: "0.9rem", paddingBottom: "0.55rem" }}>
            <input type="checkbox" checked={bulk.onlyWithoutHouse} onChange={(e) => setBulk({ ...bulk, onlyWithoutHouse: e.target.checked })} />
            Only students who have no house yet
          </label>
          <Button disabled={!bulk.classSectionId || busy} onClick={applyBulk}>Apply</Button>
        </div>
      </div>

      {(adding || editing) && (
        <Modal title={editing ? `Edit ${editing.name}` : "Add a house"} onClose={() => { setAdding(false); setEditing(null); }}>
          <div style={{ display: "flex", gap: "0.75rem", alignItems: "end", flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 220px" }}>
              <Input label="House name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Red" />
            </div>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: "0.85rem", fontWeight: 600 }}>
              Colour
              <input type="color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} style={{ width: 56, height: 38, border: "1px solid var(--erp-border)", borderRadius: 8, padding: 2 }} />
            </label>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem", marginTop: "1rem" }}>
            <Button variant="ghost" onClick={() => { setAdding(false); setEditing(null); }}>Cancel</Button>
            <Button isLoading={busy} disabled={form.name.trim().length < 2} onClick={save}>Save</Button>
          </div>
        </Modal>
      )}
    </Card>
  );
};

// The details the office can let a class teacher edit, grouped as on the student form.
const FIELD_GROUPS: Array<{ title: string; fields: string[]; note?: string }> = [
  { title: "Basic details", fields: ["name", "dob", "gender", "category", "nationality", "bloodGroup", "houseId"] },
  { title: "Family & contact", fields: ["fatherName", "fatherContact", "motherName", "motherContact", "contactNumber", "address", "previousSchool"] },
  { title: "Government IDs", fields: ["aadharNumber", "apaarId"], note: "Teachers see the full number." },
  { title: "School record", fields: ["rollNo", "admissionDate"] },
  { title: "Transport", fields: ["transport"], note: "Village and vehicle trip. Only until the student's transport is first billed; after that the office changes it." },
  { title: "Fees", fields: ["previousDues"], note: "Old dues from the old records (the opening Previous Dues bill). Saved straight away and logged; never below what's already paid." },
  { title: "Photo", fields: ["photoUrl"], note: "Changed one student at a time." },
];

const FieldPicker = ({ title, intro, initial, labels, busy, onCancel, onSave }: {
  title: string; intro: string; initial: string[]; labels: Record<string, string>; busy: boolean; onCancel: () => void; onSave: (fields: string[]) => void;
}) => {
  const all = FIELD_GROUPS.flatMap((g) => g.fields);
  const [picked, setPicked] = useState<Set<string>>(new Set(initial));
  const toggle = (f: string) => setPicked((p) => { const n = new Set(p); if (n.has(f)) n.delete(f); else n.add(f); return n; });
  return (
    <Modal title={title} size="lg" onClose={onCancel}>
      <p style={{ ...muted, marginTop: 0 }}>{intro}</p>
      <div style={{ display: "flex", gap: "0.5rem", marginBottom: "0.6rem" }}>
        <Button size="sm" variant="outline" onClick={() => setPicked(new Set(all))}>Tick all</Button>
        <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>Clear</Button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "0.9rem" }}>
        {FIELD_GROUPS.map((g) => (
          <fieldset key={g.title} style={{ border: "1px solid var(--erp-border)", borderRadius: 10, padding: "0.6rem 0.8rem", margin: 0 }}>
            <legend style={{ fontWeight: 600, padding: "0 0.3rem" }}>{g.title}</legend>
            {g.fields.map((f) => (
              <label key={f} style={{ display: "flex", gap: "0.45rem", alignItems: "center", padding: "0.18rem 0", cursor: "pointer" }}>
                <input type="checkbox" checked={picked.has(f)} onChange={() => toggle(f)} />
                {labels[f] ?? f}
              </label>
            ))}
            {g.note && <p style={{ ...muted, fontSize: "0.8rem", margin: "0.3rem 0 0" }}>{g.note}</p>}
          </fieldset>
        ))}
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: "0.5rem", marginTop: "1rem" }}>
        <span style={{ ...muted, flex: 1 }}>{picked.size} detail{picked.size === 1 ? "" : "s"} ticked</span>
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button isLoading={busy} disabled={!picked.size} onClick={() => onSave(all.filter((f) => picked.has(f)))}>Allow editing</Button>
      </div>
    </Modal>
  );
};

const STATE_BADGE = {
  ON: { tone: "success", label: "Can edit" },
  STOPPED: { tone: "warning", label: "Stopped" },
  OFF: { tone: "neutral", label: "Not allowed" },
} as const;

const TeachersCard = ({ run, busy, ask }: { run: Runner; busy: boolean; ask: (p: Pending) => void }) => {
  const { data: teachers = [], isLoading } = useGetTeacherEditPermissionsQuery();
  const { data: offerable = [] } = useGetTeacherOfferableFieldsQuery();
  const [setPerm] = useSetTeacherEditPermissionMutation();
  const [picking, setPicking] = useState<{ staffIds?: number[]; all?: boolean; name: string; initial: string[] } | null>(null);
  const labels = Object.fromEntries(offerable.map((f) => [f.field, f.label]));
  const allowedCount = teachers.filter((t) => t.canEditStudents).length;
  const summary = (fields: string[]) => {
    const names = fields.map((f) => labels[f] ?? f);
    return names.length > 6 ? `${names.slice(0, 6).join(", ")} and ${names.length - 6} more` : names.join(", ");
  };

  return (
    <Card
      title="Class teachers can edit their students' details"
      subtitle="Tick which details each class teacher may change. They see their whole class on one page with the details filled in, correct them and save all at once. Their own class only. Reg no, class and logins stay with the office. Every change is recorded with their name."
    >
      {isLoading ? (
        <Spinner />
      ) : !teachers.length ? (
        <EmptyState title="No class teachers yet" description="Set a class teacher for each class in Class Sections (left menu, under Academics); they appear here." />
      ) : (
        <>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center", marginBottom: "0.4rem" }}>
            <span style={muted}>{allowedCount} of {teachers.length} can edit</span>
            <span style={{ flex: 1 }} />
            <Button size="sm" variant="outline" disabled={busy}
              onClick={() => setPicking({ all: true, name: `all ${teachers.length} class teachers`, initial: teachers.find((t) => t.canEditStudents)?.fields ?? [] })}>
              Allow all…
            </Button>
            <Button size="sm" variant="outline" disabled={busy || allowedCount === 0}
              onClick={() => ask({ title: "Stop all class teachers?", message: "No class teacher will be able to edit student details. Their page will say the school office has stopped it. The ticked details are kept for when you allow them again.", run: () => setPerm({ allClassTeachers: true, allowed: false }).unwrap() })}>
              Stop all
            </Button>
          </div>
          {teachers.map((t) => {
            const badge = STATE_BADGE[t.state] ?? STATE_BADGE.OFF;
            return (
              <div key={t.staffId} style={row}>
                <div style={{ flex: "1 1 260px", minWidth: 0 }}>
                  <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                    <strong>{t.name}</strong>
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                    <span style={muted}>Class teacher of {t.classes.join(", ")}</span>
                  </div>
                  {t.state !== "OFF" && <div style={{ ...muted, fontSize: "0.82rem", marginTop: 2 }}>{t.state === "ON" ? "Can edit" : "Was allowed"}: {summary(t.fields)}</div>}
                </div>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setPicking({ staffIds: [t.staffId], name: t.name, initial: t.state === "OFF" ? [] : t.fields })}>
                  {t.state === "ON" ? "Change details…" : "Allow…"}
                </Button>
                {t.canEditStudents && (
                  <Button size="sm" variant="ghost" disabled={busy}
                    onClick={() => run(() => setPerm({ staffIds: [t.staffId], allowed: false }).unwrap(), `${t.name} can no longer edit`)}>
                    Stop
                  </Button>
                )}
              </div>
            );
          })}
        </>
      )}
      {picking && (
        <FieldPicker
          title={`What may ${picking.name} edit?`}
          intro="Tick the details they can change for the students of their own class. You can change this or stop it any time."
          initial={picking.initial}
          labels={labels}
          busy={busy}
          onCancel={() => setPicking(null)}
          onSave={(fields) =>
            run(() => setPerm({ ...(picking.all ? { allClassTeachers: true } : { staffIds: picking.staffIds }), allowed: true, fields }).unwrap(), picking.all ? "All class teachers can now edit" : `${picking.name} can now edit`).then(() => setPicking(null))
          }
        />
      )}
    </Card>
  );
};

const StudentsCard = ({ run, busy, ask }: { run: Runner; busy: boolean; ask: (p: Pending) => void }) => {
  const { data: rows = [], isLoading } = useGetStudentEditPermissionsQuery();
  const [setPerm] = useSetStudentEditPermissionMutation();
  const sorted = [...rows].sort((a, b) => classRank(a.className) - classRank(b.className) || a.section.localeCompare(b.section));
  const total = rows.reduce((t, r) => t + r.total, 0);
  const allowed = rows.reduce((t, r) => t + r.allowed, 0);

  return (
    <Card
      title="Students can ask to change their details"
      subtitle="From their own login: mobile numbers, address, parents' names, blood group and photo. Each request waits for the class teacher (if allowed to edit) or the office to approve it. For one student, use the switch on their profile page."
    >
      {isLoading ? (
        <Spinner />
      ) : (
        <>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center", marginBottom: "0.4rem" }}>
            <span style={muted}>{allowed} of {total} students allowed</span>
            <span style={{ flex: 1 }} />
            <Button size="sm" variant="outline" disabled={busy || allowed === total}
              onClick={() => ask({ title: "Allow every student?", message: `All ${total} current students will be able to send change requests.`, run: () => setPerm({ all: true, allowed: true }).unwrap() })}>
              Allow all students
            </Button>
            <Button size="sm" variant="outline" disabled={busy || allowed === 0}
              onClick={() => ask({ title: "Stop every student?", message: "No student will be able to send new change requests. Requests already sent still wait for review.", run: () => setPerm({ all: true, allowed: false }).unwrap() })}>
              Stop all
            </Button>
          </div>
          {sorted.map((r) => (
            <div key={r.classSectionId} style={row}>
              <strong style={{ minWidth: 90 }}>{r.className} - {r.section}</strong>
              <span style={muted}>{r.allowed} of {r.total} allowed</span>
              {r.total > 0 && r.allowed === r.total && <Badge tone="success">Whole class</Badge>}
              <span style={{ flex: 1 }} />
              <Button size="sm" variant="outline" disabled={busy || !r.total || r.allowed === r.total}
                onClick={() => run(() => setPerm({ classSectionId: r.classSectionId, allowed: true }).unwrap(), `${r.className} ${r.section}: allowed`)}>Allow class</Button>
              <Button size="sm" variant="ghost" disabled={busy || r.allowed === 0}
                onClick={() => run(() => setPerm({ classSectionId: r.classSectionId, allowed: false }).unwrap(), `${r.className} ${r.section}: stopped`)}>Stop class</Button>
            </div>
          ))}
        </>
      )}
    </Card>
  );
};

export default StudentRecordsPanel;
