import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "react-toastify";
import { Badge, Button, Card, ConfirmDialog, EmptyState, FormGrid, FormSection, Input, Modal, Select, Spinner, Table } from "../../../../components/ui";
import type { TableColumn } from "../../../../components/ui";
import {
  useCreateTransportRouteMutation,
  useGetTransportRoutesQuery,
  useGetVehiclesQuery,
  useGetVillagesQuery,
  useSetRouteVillagesMutation,
  useUpdateTransportRouteMutation,
  useDeleteTransportRouteMutation,
} from "../../../../store/api/transport.api";
import { useCan } from "../../../../store/permissions";
import styles from "./AdminTransportPage.module.css";

interface RouteFormInputs {
  routeName: string;
  vehicleId: string;
  tripNo: string;
  startTime: string;
  stops: string;
  isActive: string;
}

const blank: RouteFormInputs = { routeName: "", vehicleId: "", tripNo: "", startTime: "", stops: "", isActive: "true" };

const getErrorMessage = (err: unknown, fallback: string) => {
  if (err && typeof err === "object" && "data" in err) {
    const data = (err as { data?: { message?: string } }).data;
    if (data?.message) return data.message;
  }
  return fallback;
};

const vehicleLabel = (v?: IVehicle | null) => (v ? `${v.vehicleType ? `${v.vehicleType} · ` : ""}${v.vehicleNo}` : "");

// Each route is one morning trip of a vehicle (R1 = the Magic's Trip 1…). Villages are put on a
// trip in pick-up order; every student from those villages is counted on that trip, unless the
// student has a different route of their own.
const RoutesSection = () => {
  const can = useCan();
  const canEdit = can("transport.edit");
  const { data: routes, isLoading, isError } = useGetTransportRoutesQuery();
  const { data: vehicles } = useGetVehiclesQuery();
  const { data: villages } = useGetVillagesQuery();
  const [createRoute, { isLoading: isCreating }] = useCreateTransportRouteMutation();
  const [updateRoute, { isLoading: isUpdating }] = useUpdateTransportRouteMutation();
  const [setRouteVillages, { isLoading: savingVillages }] = useSetRouteVillagesMutation();
  const [deleteRoute, { isLoading: deleting }] = useDeleteTransportRouteMutation();
  // Delete: an empty trip asks to confirm; a trip with villages (or students) only warns.
  const [deleting_, setDeleting] = useState<ITransportRoute | null>(null);
  const handleDelete = async () => {
    if (!deleting_) return;
    try {
      await deleteRoute(deleting_.id).unwrap();
      toast.success(`Deleted ${deleting_.routeName}`);
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't delete the trip"));
    }
    setDeleting(null);
  };

  const [vehicleFilter, setVehicleFilter] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRoute, setEditingRoute] = useState<ITransportRoute | null>(null);
  const [villageRoute, setVillageRoute] = useState<ITransportRoute | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [search, setSearch] = useState("");

  const { register, handleSubmit, reset, formState: { errors } } = useForm<RouteFormInputs>({ defaultValues: blank });

  const vehicleOptions = (vehicles ?? []).map((v) => ({ label: vehicleLabel(v), value: String(v.id) }));
  const routeName = (id?: number | null) => routes?.find((r) => r.id === id)?.routeName;

  const shown = useMemo(
    () =>
      (routes ?? [])
        .filter((r) => !vehicleFilter || (vehicleFilter === "-" ? !r.vehicleId : String(r.vehicleId) === vehicleFilter))
        .slice()
        .sort((a, b) => a.routeName.localeCompare(b.routeName, undefined, { numeric: true })),
    [routes, vehicleFilter]
  );

  const openCreate = () => {
    setEditingRoute(null);
    reset(blank);
    setIsModalOpen(true);
  };

  const openEdit = (r: ITransportRoute) => {
    setEditingRoute(r);
    reset({
      routeName: r.routeName,
      vehicleId: r.vehicleId ? String(r.vehicleId) : "",
      tripNo: r.tripNo ? String(r.tripNo) : "",
      startTime: r.startTime ?? "",
      stops: r.stops ?? "",
      isActive: r.isActive === false ? "false" : "true",
    });
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingRoute(null);
    reset(blank);
  };

  const onSubmit = async (values: RouteFormInputs) => {
    const body = {
      routeName: values.routeName.trim(),
      vehicleId: values.vehicleId ? Number(values.vehicleId) : null,
      tripNo: values.tripNo ? Number(values.tripNo) : null,
      startTime: values.startTime || null,
      stops: values.stops.trim() || null,
      isActive: values.isActive === "true",
    };
    try {
      if (editingRoute) {
        await updateRoute({ id: editingRoute.id, ...body }).unwrap();
        toast.success("Trip updated");
      } else {
        await createRoute(body).unwrap();
        toast.success("Trip added");
      }
      closeModal();
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't save the trip"));
    }
  };

  const openVillages = (r: ITransportRoute) => {
    setVillageRoute(r);
    setPicked((r.villages ?? []).map((v) => v.id));
    setSearch("");
  };

  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= picked.length) return;
    const next = picked.slice();
    [next[i], next[j]] = [next[j], next[i]];
    setPicked(next);
  };

  const saveVillages = async () => {
    if (!villageRoute) return;
    try {
      await setRouteVillages({ id: villageRoute.id, villageIds: picked }).unwrap();
      toast.success(`Villages saved for ${villageRoute.routeName}`);
      setVillageRoute(null);
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't save the villages"));
    }
  };

  const villageById = new Map((villages ?? []).map((v) => [v.id, v]));
  const available = (villages ?? []).filter((v) => !v.isOther)
    .filter((v) => !picked.includes(v.id))
    .filter((v) => !search.trim() || v.name.toLowerCase().includes(search.trim().toLowerCase()));

  const columns: TableColumn<ITransportRoute>[] = [
    { key: "routeName", label: "Route", sortValue: (r) => r.routeName, render: (r) => <strong>{r.routeName}</strong> },
    { key: "vehicle", label: "Vehicle", sortValue: (r) => vehicleLabel(r.vehicle), render: (r) => (r.vehicle ? vehicleLabel(r.vehicle) : <Badge tone="warning">No vehicle</Badge>) },
    { key: "trip", label: "Trip", sortValue: (r) => r.tripNo, render: (r) => (r.tripNo ? `Trip ${r.tripNo}` : "—") },
    { key: "time", label: "Starts", sortValue: (r) => r.startTime, render: (r) => r.startTime ?? "—" },
    {
      key: "villages",
      label: "Villages (pick-up order)",
      render: (r) =>
        r.villages && r.villages.length ? (
          <span style={{ fontSize: "0.85rem" }}>{r.villages.map((v) => v.name).join(" → ")}</span>
        ) : (
          <Badge tone="neutral">None yet</Badge>
        ),
    },
    {
      key: "students",
      label: "Students",
      sortValue: (r) => r.studentCount ?? (r.villages ?? []).reduce((t, v) => t + (v._count?.assignments ?? 0), 0),
      render: (r) => {
        const count = r.studentCount ?? (r.villages ?? []).reduce((t, v) => t + (v._count?.assignments ?? 0), 0);
        return (
          <span title={`${count} student${count === 1 ? "" : "s"} riding this trip (village default + reassigned students)`}>
            <Badge tone="info">{count}</Badge>
          </span>
        );
      },
    },
    { key: "status", label: "Status", render: (r) => (r.isActive === false ? <Badge tone="neutral">Not running</Badge> : <Badge tone="success">Running</Badge>) },
    ...(canEdit
      ? [
          {
            key: "actions",
            label: "",
            render: (r: ITransportRoute) => (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <Button type="button" size="sm" variant="outline" onClick={() => openEdit(r)}>
                  Edit
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => openVillages(r)}>
                  Villages
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setDeleting(r)}>
                  Delete
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <Card
      title="Trips & Routes"
      subtitle="Each route is one morning trip of a vehicle. Put the villages it picks up on it, in order."
      action={canEdit ? <Button type="button" onClick={openCreate}>+ Add trip</Button> : undefined}
    >
      {isLoading ? (
        <Spinner />
      ) : isError ? (
        <EmptyState title="Couldn't load trips" description="Please try refreshing the page." />
      ) : !routes || routes.length === 0 ? (
        <EmptyState title="No trips yet" description="Add a trip for each vehicle run, then put its villages on it." action={canEdit ? <Button type="button" onClick={openCreate}>+ Add trip</Button> : undefined} />
      ) : (
        <>
          <div className={styles.filterRow}>
            <Select
              label="Vehicle"
              value={vehicleFilter}
              onChange={(e) => setVehicleFilter(e.target.value)}
              options={[{ label: "All vehicles", value: "" }, ...vehicleOptions, { label: "No vehicle yet", value: "-" }]}
            />
          </div>
          <Table columns={columns} data={shown} keyField="id" />
        </>
      )}

      {isModalOpen && (
        <Modal title={editingRoute ? `Edit ${editingRoute.routeName}` : "Add trip"} onClose={closeModal}>
          <form onSubmit={handleSubmit(onSubmit)}>
            <FormSection title="Trip">
              <FormGrid>
                <Input
                  label="Route name"
                  placeholder="e.g. R1"
                  required
                  error={errors.routeName?.message}
                  {...register("routeName", { required: "Route name is required" })}
                />
                <Select label="Vehicle" placeholder="No vehicle yet" options={vehicleOptions} {...register("vehicleId")} />
                <Select
                  label="Trip number"
                  placeholder="—"
                  options={[1, 2, 3, 4, 5].map((n) => ({ label: `Trip ${n}`, value: String(n) }))}
                  {...register("tripNo")}
                />
                <Input label="Start time" type="time" hint="When the vehicle leaves for this trip" {...register("startTime")} />
                <Select
                  label="Status"
                  options={[
                    { label: "Running", value: "true" },
                    { label: "Not running", value: "false" },
                  ]}
                  {...register("isActive")}
                />
                <Input label="Notes" placeholder="e.g. waits at the temple turn" style={{ gridColumn: "1 / -1" }} {...register("stops")} />
              </FormGrid>
            </FormSection>
            <div className={styles.formActions}>
              <Button type="button" variant="ghost" onClick={closeModal}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" isLoading={editingRoute ? isUpdating : isCreating}>
                {editingRoute ? "Save changes" : "Add trip"}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {villageRoute && (
        <Modal title={`Villages on ${villageRoute.routeName}${villageRoute.vehicle ? ` · ${vehicleLabel(villageRoute.vehicle)}` : ""}`} onClose={() => setVillageRoute(null)} size="lg">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "1rem" }}>
            <div>
              <h4 style={{ margin: "0 0 0.5rem" }}>On this trip, in pick-up order ({picked.length})</h4>
              {picked.length === 0 ? (
                <p style={{ color: "var(--erp-text-muted)", fontSize: "0.9rem" }}>Add villages from the list.</p>
              ) : (
                <ol style={{ margin: 0, paddingLeft: "1.25rem", display: "flex", flexDirection: "column", gap: 4 }}>
                  {picked.map((id, i) => (
                    <li key={id}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, justifyContent: "space-between" }}>
                        <span>{villageById.get(id)?.name ?? `#${id}`}</span>
                        <span style={{ display: "flex", gap: 2 }}>
                          <Button size="sm" variant="ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</Button>
                          <Button size="sm" variant="ghost" onClick={() => move(i, 1)} disabled={i === picked.length - 1} aria-label="Move down">↓</Button>
                          <Button size="sm" variant="ghost" onClick={() => setPicked(picked.filter((x) => x !== id))}>Remove</Button>
                        </span>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
            <div>
              <Input label="Find a village" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Type a name" />
              <div style={{ maxHeight: 320, overflowY: "auto", marginTop: 8, border: "1px solid var(--erp-border)", borderRadius: 8 }}>
                {available.map((v) => {
                  const other = v.routeId && v.routeId !== villageRoute.id ? routeName(v.routeId) : null;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setPicked([...picked, v.id])}
                      style={{ display: "flex", width: "100%", justifyContent: "space-between", gap: 8, padding: "0.45rem 0.7rem", border: "none", borderBottom: "1px solid var(--erp-border)", background: "transparent", cursor: "pointer", textAlign: "left" }}
                    >
                      <span>+ {v.name}</span>
                      {other && <span style={{ fontSize: "0.8rem", color: "var(--erp-warning-700, #b45309)" }}>now on {other}</span>}
                    </button>
                  );
                })}
                {available.length === 0 && <p style={{ padding: "0.6rem", margin: 0, color: "var(--erp-text-muted)" }}>No villages match.</p>}
              </div>
              <p style={{ fontSize: "0.8rem", color: "var(--erp-text-muted)" }}>A village is picked up by one trip. Adding one marked "now on…" moves it to this trip.</p>
            </div>
          </div>
          <div className={styles.formActions}>
            <Button type="button" variant="ghost" onClick={() => setVillageRoute(null)}>
              Cancel
            </Button>
            <Button type="button" onClick={saveVillages} isLoading={savingVillages}>
              Save villages
            </Button>
          </div>
        </Modal>
      )}
      {deleting_ && (() => {
        const villageNames = (deleting_.villages ?? []).map((v) => v.name);
        const students = deleting_._count?.students ?? 0;
        if (villageNames.length || students) {
          return (
            <Modal title={`Can't delete ${deleting_.routeName}`} onClose={() => setDeleting(null)}>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                <p style={{ margin: 0, padding: "0.7rem 0.85rem", borderRadius: 8, background: "rgba(217, 119, 6, 0.08)", border: "1px solid rgba(217, 119, 6, 0.35)", color: "#92400e", fontSize: "0.9rem" }}>
                  This trip isn&apos;t empty, so it won&apos;t be deleted.
                  {villageNames.length > 0 && <> It still picks up <b>{villageNames.length} village{villageNames.length === 1 ? "" : "s"}</b>: {villageNames.join(", ")}. Remove them from the trip first (Villages).</>}
                  {students > 0 && <> <b>{students} student{students === 1 ? "" : "s"}</b> have this trip on their record; change their trip first.</>}
                </p>
                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: "0.5rem" }}>
                  <Button type="button" variant="ghost" onClick={() => setDeleting(null)}>Close</Button>
                  {villageNames.length > 0 && (
                    <Button type="button" onClick={() => { const r = deleting_; setDeleting(null); openVillages(r); }}>
                      Remove villages
                    </Button>
                  )}
                </div>
              </div>
            </Modal>
          );
        }
        return (
          <ConfirmDialog
            title="Delete trip"
            message={`Delete "${deleting_.routeName}"? It has no villages or students. This can't be undone.`}
            confirmLabel="Delete trip"
            isLoading={deleting}
            onCancel={() => setDeleting(null)}
            onConfirm={handleDelete}
          />
        );
      })()}
    </Card>
  );
};

export default RoutesSection;
