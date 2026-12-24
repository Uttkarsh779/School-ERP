import { useEffect, useState } from "react";
import { toast } from "react-toastify";
import { Button, FormGrid, FormSection, ImageUpload, Input, Modal, Select, Spinner } from "../../../../components/ui";
import { useGetTeacherEditFormQuery, useTeacherUpdateStudentMutation } from "../../../../store/api/studentEdit.api";

const errMsg = (e: unknown, fallback: string) => (e as { data?: { message?: string } })?.data?.message ?? fallback;

const GENDERS = [{ label: "Male", value: "MALE" }, { label: "Female", value: "FEMALE" }, { label: "Other", value: "OTHER" }];
const CATEGORIES = ["GENERAL", "OBC", "SC", "ST", "EWS"].map((c) => ({ label: c === "GENERAL" ? "General" : c, value: c }));

type Values = Record<string, string>;
const asStrings = (v: Record<string, string | number | null>): Values => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x == null ? "" : String(x)]));

// A class teacher (with editing turned on) edits one student: only the details the office
// allowed them (roll no, transport and old dues are on the class sheet).
// Aadhaar / APAAR: an empty box keeps the number on file.
const TeacherEditStudentModal = ({ studentId, onClose }: { studentId: number; onClose: () => void }) => {
  const { data, isLoading, isError, error } = useGetTeacherEditFormQuery(studentId, { refetchOnMountOrArgChange: true });
  const [save, { isLoading: saving }] = useTeacherUpdateStudentMutation();
  const [form, setForm] = useState<Values | null>(null);
  const [initial, setInitial] = useState<Values | null>(null);

  useEffect(() => {
    if (data) {
      const v = asStrings(data.values);
      // "villageId|routeId|own place name" (the name is for a zone's Other place entry)
      if (data.transport) v.transport = `${data.transport.villageId ?? ""}|${data.transport.routeId ?? ""}|${data.transport.otherPlace ?? ""}`;
      setForm(v);
      setInitial(v);
    }
  }, [data]);

  const has = (k: string) => !!data?.fields?.includes(k);
  const set = (k: string) => (e: { target: { value: string } }) => setForm((f) => (f ? { ...f, [k]: e.target.value } : f));
  const changed = form && initial ? Object.keys(form).filter((k) => form[k] !== initial[k]) : [];

  const onSave = async () => {
    if (!form || !changed.length) return onClose();
    const body: Record<string, unknown> = {};
    for (const k of changed) {
      if (k === "transport") {
        const [villageId, routeId, ...place] = form[k].split("|");
        body[k] = { villageId: villageId ? Number(villageId) : null, routeId: villageId && routeId ? Number(routeId) : null, otherPlace: place.join("|").trim() || null };
      } else body[k] = k === "houseId" ? (form[k] ? Number(form[k]) : null) : form[k] || null;
    }
    try {
      const res = await save({ id: studentId, ...body }).unwrap();
      toast.success(res.message ?? "Saved");
      onClose();
    } catch (e) {
      toast.error(errMsg(e, "Couldn't save the changes"));
    }
  };

  return (
    <Modal title={data ? `Edit details · ${data.student.name}` : "Edit details"} size="lg" onClose={onClose}>
      {isLoading || (!form && !isError) ? (
        <Spinner />
      ) : isError || !data || !form ? (
        <p style={{ color: "var(--erp-text-muted)" }}>{errMsg(error, "Couldn't open this student's details.")}</p>
      ) : (
        <>
          <p style={{ margin: "0 0 0.8rem", fontSize: "0.86rem", color: "var(--erp-text-muted)" }}>
            {data.student.classSection} · Roll {data.student.rollNo || "—"} · Reg no {data.student.admissionNo}. Only the details the office allowed you are shown. For the whole class at once (and roll no, old dues), use Class details. Your changes are saved with your name.
          </p>
          {["name", "dob", "gender", "bloodGroup", "category", "nationality", "houseId"].some(has) && <FormSection title="Personal">
            <FormGrid>
              {has("name") && <Input label="Full name" required value={form.name} onChange={set("name")} />}
              {has("dob") && <Input label="Date of birth" type="date" value={form.dob} onChange={set("dob")} />}
              {has("gender") && <Select label="Gender" options={GENDERS} placeholder="Select" value={form.gender} onChange={set("gender")} />}
              {has("bloodGroup") && <Input label="Blood group" placeholder="e.g. O+" value={form.bloodGroup} onChange={set("bloodGroup")} />}
              {has("category") && <Select label="Category" options={CATEGORIES} placeholder="Select" value={form.category} onChange={set("category")} />}
              {has("nationality") && <Input label="Nationality" value={form.nationality} onChange={set("nationality")} />}
              {has("houseId") && <Select label="House" options={[{ label: "No house", value: "" }, ...data.houses.map((h) => ({ label: h.name, value: String(h.id) }))]} value={form.houseId} onChange={set("houseId")} />}
            </FormGrid>
          </FormSection>}
          {["fatherName", "fatherContact", "motherName", "motherContact", "contactNumber", "address", "previousSchool", "admissionDate"].some(has) && <FormSection title="Family & contact">
            <FormGrid>
              {has("fatherName") && <Input label="Father's name" value={form.fatherName} onChange={set("fatherName")} />}
              {has("fatherContact") && <Input label="Father's mobile" inputMode="tel" value={form.fatherContact} onChange={set("fatherContact")} />}
              {has("motherName") && <Input label="Mother's name" value={form.motherName} onChange={set("motherName")} />}
              {has("motherContact") && <Input label="Mother's mobile" inputMode="tel" value={form.motherContact} onChange={set("motherContact")} />}
              {has("contactNumber") && <Input label="Student's mobile" inputMode="tel" value={form.contactNumber} onChange={set("contactNumber")} />}
              {has("address") && <Input label="Address" value={form.address} onChange={set("address")} />}
              {has("previousSchool") && <Input label="Previous school" value={form.previousSchool} onChange={set("previousSchool")} />}
              {has("admissionDate") && <Input label="Admission date" type="date" value={form.admissionDate} onChange={set("admissionDate")} />}
            </FormGrid>
          </FormSection>}
          {data.transport && (() => {
            const t = data.transport;
            const [villageId = "", routeId = "", ...place] = (form.transport ?? "||").split("|");
            const otherPlace = place.join("|");
            const isOther = !!t.villages.find((v) => String(v.id) === villageId)?.isOther;
            const setT = (vid: string, rid: string, p = otherPlace) =>
              setForm((f) => (f ? { ...f, transport: `${vid}|${vid ? rid : ""}|${vid ? p.replace(/\|/g, " ") : ""}` } : f));
            return (
              <FormSection title="Transport">
                <FormGrid>
                  <Select
                    label="Village"
                    value={villageId}
                    disabled={t.locked}
                    onChange={(e) => setT(e.target.value, routeId)}
                    options={[{ label: "Not on transport", value: "" }, ...t.villages.map((v) => ({ label: v.isOther ? v.name : `${v.name} (₹${v.monthlyFee})`, value: String(v.id) }))]}
                  />
                  {isOther && (
                    <Input
                      label="Name of the student's place *"
                      value={otherPlace}
                      onChange={(e) => setT(villageId, routeId, e.target.value)}
                      placeholder="e.g. Rampur Tola"
                    />
                  )}
                  <Select
                    label="Vehicle trip"
                    value={routeId}
                    disabled={!villageId}
                    onChange={(e) => setT(villageId, e.target.value)}
                    options={[{ label: "Village's trip", value: "" }, ...t.routes.map((r) => ({ label: r.name, value: String(r.id) }))]}
                  />
                </FormGrid>
                <p style={{ margin: "0.4rem 0 0", fontSize: "0.82rem", color: "var(--erp-text-muted)" }}>
                  {t.locked ? "Transport has been billed already, so the village can't be changed here. Ask the office." : isOther ? "The place isn't on the list: the zone's fee is billed and the place name is kept." : "Choose from the lists. If the place isn't listed, pick Other place for the zone with the same fee."}
                </p>
              </FormSection>
            );
          })()}
          {(has("aadharNumber") || has("apaarId")) && <FormSection title="Government IDs">
            <FormGrid>
              {has("aadharNumber") && <Input
                label="Aadhaar number"
                inputMode="numeric"
                value={form.aadharNumber}
                onChange={set("aadharNumber")}
                placeholder={data.idsOnFile.aadharNumber ? `On file: ${data.idsOnFile.aadharNumber}` : "Not on file"}
                hint="Leave empty to keep the number on file. 12 digits."
              />}
              {has("apaarId") && <Input
                label="APAAR ID"
                value={form.apaarId}
                onChange={set("apaarId")}
                placeholder={data.idsOnFile.apaarId ? `On file: ${data.idsOnFile.apaarId}` : "Not on file"}
                hint="Leave empty to keep the ID on file."
              />}
            </FormGrid>
          </FormSection>}
          {has("photoUrl") && <FormSection title="Photo">
            <ImageUpload label="Passport-size photo" value={form.photoUrl} onChange={(url) => setForm((f) => (f ? { ...f, photoUrl: url } : f))} folder="school_erp/students" />
          </FormSection>}
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: "0.6rem", marginTop: "1rem" }}>
            <span style={{ flex: 1, fontSize: "0.85rem", color: "var(--erp-text-muted)" }}>{changed.length ? `${changed.length} change${changed.length === 1 ? "" : "s"}` : "No changes yet"}</span>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button isLoading={saving} disabled={!changed.length || (has("name") && !form.name?.trim())} onClick={onSave}>Save changes</Button>
          </div>
        </>
      )}
    </Modal>
  );
};

export default TeacherEditStudentModal;
