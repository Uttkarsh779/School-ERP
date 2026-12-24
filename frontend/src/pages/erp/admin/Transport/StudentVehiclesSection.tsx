import { useMemo, useState } from "react";
import { toast } from "react-toastify";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Input, Select, Spinner, Table } from "../../../../components/ui";
import type { TableColumn } from "../../../../components/ui";
import { useGetStudentTripsQuery, useSetStudentsTripMutation } from "../../../../store/api/transport.api";
import type { StudentTripRow } from "../../../../store/api/transport.api";
import { useCan } from "../../../../store/permissions";

const getErrorMessage = (err: unknown, fallback: string) => {
  if (err && typeof err === "object" && "data" in err) {
    const data = (err as { data?: { message?: string } }).data;
    if (data?.message) return data.message;
  }
  return fallback;
};

const classLabel = (r: StudentTripRow) => `${r.className}${r.section ? ` ${r.section}` : ""}`;
// The trip a student is counted on: their own trip, else their village's trip.
const tripOf = (r: StudentTripRow) => r.ownTripId ?? r.villageTripId;

// Every student on transport with the vehicle/trip they ride. Tick students and move them to
// another vehicle/trip in one go. "Village's trip" clears their own trip so they follow the village.
const StudentVehiclesSection = () => {
  const can = useCan();
  const canEdit = can("transport.edit");
  const { data, isLoading } = useGetStudentTripsQuery();
  const [setTrip, { isLoading: moving }] = useSetStudentsTripMutation();

  const [search, setSearch] = useState("");
  const [classFilter, setClassFilter] = useState("");
  const [placeFilter, setPlaceFilter] = useState("");
  const [tripFilter, setTripFilter] = useState("");
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [target, setTarget] = useState("");
  const [confirming, setConfirming] = useState(false);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const trips = useMemo(() => data?.trips ?? [], [data]);
  const tripName = useMemo(() => new Map(trips.map((t) => [t.id, t.name])), [trips]);

  const classOptions = useMemo(() => {
    const m = new Map<number, string>();
    rows.forEach((r) => r.classSectionId && m.set(r.classSectionId, classLabel(r)));
    return [...m].map(([value, label]) => ({ value: String(value), label }));
  }, [rows]);
  const placeOptions = useMemo(
    () => [...new Set(rows.map((r) => r.place))].sort((a, b) => a.localeCompare(b)).map((p) => ({ value: p, label: p })),
    [rows],
  );
  const tripFilterOptions = [
    { label: "All vehicles / trips", value: "" },
    ...trips.map((t) => ({ label: t.name, value: String(t.id) })),
    { label: "Village's trip (own vehicle not set)", value: "village" },
    { label: "No trip at all", value: "none" },
  ];

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (q && !r.name.toLowerCase().includes(q) && !r.admissionNo.toLowerCase().includes(q)) return false;
      if (classFilter && String(r.classSectionId) !== classFilter) return false;
      if (placeFilter && r.place !== placeFilter) return false;
      if (tripFilter === "village") return r.ownTripId === null && r.villageTripId !== null;
      if (tripFilter === "none") return tripOf(r) === null;
      if (tripFilter) return String(tripOf(r)) === tripFilter;
      return true;
    });
  }, [rows, search, classFilter, placeFilter, tripFilter]);

  const allShownPicked = shown.length > 0 && shown.every((r) => picked.has(r.id));
  const toggle = (id: number) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAllShown = () =>
    setPicked((prev) => {
      const next = new Set(prev);
      shown.forEach((r) => (allShownPicked ? next.delete(r.id) : next.add(r.id)));
      return next;
    });

  const targetName = target === "village" ? "their village's trip" : tripName.get(Number(target)) ?? "";
  const move = async () => {
    try {
      const res = await setTrip({ studentIds: [...picked], routeId: target === "village" ? null : Number(target) }).unwrap();
      toast.success(`Moved ${res.moved} student${res.moved === 1 ? "" : "s"} to ${targetName}`);
      setPicked(new Set());
      setConfirming(false);
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't move the students"));
    }
  };

  const columns: TableColumn<StudentTripRow>[] = [
    ...(canEdit
      ? [{
          key: "pick",
          label: "",
          width: "40px",
          render: (r: StudentTripRow) => (
            <input type="checkbox" aria-label={`Tick ${r.name}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} />
          ),
        }]
      : []),
    { key: "name", label: "Student", sortValue: (r) => r.name, render: (r) => (<><strong>{r.name}</strong><div style={{ color: "var(--erp-text-muted)", fontSize: "0.8rem" }}>{r.admissionNo}</div></>) },
    { key: "class", label: "Class", sortValue: (r) => classLabel(r), render: classLabel },
    { key: "place", label: "Place", sortValue: (r) => r.place, render: (r) => r.place },
    {
      key: "trip",
      label: "Vehicle / Trip",
      sortValue: (r) => (tripOf(r) ? tripName.get(tripOf(r)!) : ""),
      render: (r) => {
        const id = tripOf(r);
        if (!id) return <Badge variant="warning">No trip</Badge>;
        return (
          <>
            {tripName.get(id) ?? "—"}
            {r.ownTripId === null && <div style={{ color: "var(--erp-text-muted)", fontSize: "0.8rem" }}>Village's trip</div>}
          </>
        );
      },
    },
  ];

  if (isLoading) return <Spinner />;

  return (
    <Card
      title="Students & Vehicles"
      subtitle="Each student is counted on the vehicle/trip shown here. Until a vehicle is set for a student, they ride their village's trip."
    >
      {!rows.length ? (
        <EmptyState title="No students on transport" description="Give students a transport place first." />
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "0.75rem", marginBottom: "1rem" }}>
            <Input label="Search" placeholder="Name or admission no." value={search} onChange={(e) => setSearch(e.target.value)} />
            <Select label="Class" value={classFilter} onChange={(e) => setClassFilter(e.target.value)} options={[{ label: "All classes", value: "" }, ...classOptions]} />
            <Select label="Place" value={placeFilter} onChange={(e) => setPlaceFilter(e.target.value)} options={[{ label: "All places", value: "" }, ...placeOptions]} />
            <Select label="Vehicle / Trip" value={tripFilter} onChange={(e) => setTripFilter(e.target.value)} options={tripFilterOptions} />
          </div>

          {canEdit && (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: "0.75rem", marginBottom: "1rem" }}>
              <Button variant="secondary" onClick={toggleAllShown} disabled={!shown.length}>
                {allShownPicked ? "Untick shown" : `Tick all shown (${shown.length})`}
              </Button>
              <div style={{ minWidth: 280, flex: "1 1 280px" }}>
                <Select
                  label={`Move ${picked.size} ticked student${picked.size === 1 ? "" : "s"} to`}
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  options={[
                    { label: "Choose vehicle / trip", value: "" },
                    ...trips.map((t) => ({ label: `${t.name}${t.isActive ? "" : " (inactive)"}`, value: String(t.id) })),
                    { label: "Village's trip (clear own vehicle)", value: "village" },
                  ]}
                />
              </div>
              <Button onClick={() => setConfirming(true)} disabled={!picked.size || !target}>Move</Button>
              {picked.size > 0 && <Button variant="secondary" onClick={() => setPicked(new Set())}>Clear ticks</Button>}
            </div>
          )}

          <Table columns={columns} data={shown} keyField="id" emptyMessage="No students match these filters" />
        </>
      )}

      {confirming && (
        <ConfirmDialog
          title="Move students"
          message={`Move ${picked.size} student${picked.size === 1 ? "" : "s"} to ${targetName}? They'll be counted on that vehicle from now on.`}
          confirmLabel="Move"
          tone="primary"
          isLoading={moving}
          onCancel={() => setConfirming(false)}
          onConfirm={move}
        />
      )}
    </Card>
  );
};

export default StudentVehiclesSection;
