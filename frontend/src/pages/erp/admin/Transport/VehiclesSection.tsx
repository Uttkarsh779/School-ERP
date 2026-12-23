import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "react-toastify";
import { Badge, Button, Card, EmptyState, FormGrid, FormSection, Input, Modal, Select, Spinner, Table } from "../../../../components/ui";
import type { TableColumn } from "../../../../components/ui";
import { useCreateVehicleMutation, useGetVehiclesQuery, useUpdateVehicleMutation } from "../../../../store/api/transport.api";
import { useCan } from "../../../../store/permissions";
import styles from "./AdminTransportPage.module.css";

// Common vehicle types; "Other" lets the office type any other kind.
const VEHICLE_TYPES = ["Magic", "Cruiser", "Bus", "Mini Bus", "Van", "Auto", "E-Rickshaw"];

interface VehicleFormInputs {
  vehicleNo: string;
  vehicleType: string;
  otherType: string;
  model: string;
  capacity: string;
  driverName: string;
  driverContact: string;
  ownerName: string;
  ownerContact: string;
  notes: string;
  isActive: string;
}

const blank: VehicleFormInputs = {
  vehicleNo: "", vehicleType: "", otherType: "", model: "", capacity: "", driverName: "", driverContact: "", ownerName: "", ownerContact: "", notes: "", isActive: "true",
};

const getErrorMessage = (err: unknown, fallback: string) => {
  if (err && typeof err === "object" && "data" in err) {
    const data = (err as { data?: { message?: string } }).data;
    if (data?.message) return data.message;
  }
  return fallback;
};

const tripLabel = (t: { routeName: string; tripNo: number | null; startTime: string | null }) =>
  `${t.tripNo ? `Trip ${t.tripNo} · ` : ""}${t.routeName}${t.startTime ? ` (${t.startTime})` : ""}`;

// Vehicles (Magic, Cruiser, Bus…) with seats, driver and owner. Trips are set in "Trips & Routes".
const VehiclesSection = () => {
  const can = useCan();
  const canEdit = can("transport.edit");
  const { data: vehicles, isLoading, isError } = useGetVehiclesQuery();
  const [createVehicle, { isLoading: isCreating }] = useCreateVehicleMutation();
  const [updateVehicle, { isLoading: isUpdating }] = useUpdateVehicleMutation();
  const [typeFilter, setTypeFilter] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<IVehicle | null>(null);

  const { register, handleSubmit, reset, watch, formState: { errors } } = useForm<VehicleFormInputs>({ defaultValues: blank });
  const chosenType = watch("vehicleType");

  const typesInUse = useMemo(() => [...new Set((vehicles ?? []).map((v) => v.vehicleType).filter(Boolean) as string[])].sort(), [vehicles]);
  const shown = useMemo(() => (vehicles ?? []).filter((v) => !typeFilter || (typeFilter === "-" ? !v.vehicleType : v.vehicleType === typeFilter)), [vehicles, typeFilter]);

  const openCreateModal = () => {
    setEditingVehicle(null);
    reset(blank);
    setIsModalOpen(true);
  };

  const openEditModal = (v: IVehicle) => {
    setEditingVehicle(v);
    const known = !v.vehicleType || VEHICLE_TYPES.includes(v.vehicleType);
    reset({
      vehicleNo: v.vehicleNo,
      vehicleType: known ? v.vehicleType ?? "" : "Other",
      otherType: known ? "" : v.vehicleType ?? "",
      model: v.model ?? "",
      capacity: v.capacity != null ? String(v.capacity) : "",
      driverName: v.driverName ?? "",
      driverContact: v.driverContact ?? "",
      ownerName: v.ownerName ?? "",
      ownerContact: v.ownerContact ?? "",
      notes: v.notes ?? "",
      isActive: v.isActive === false ? "false" : "true",
    });
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingVehicle(null);
    reset(blank);
  };

  const onSubmit = async (values: VehicleFormInputs) => {
    const vehicleType = values.vehicleType === "Other" ? values.otherType.trim() : values.vehicleType;
    if (values.vehicleType === "Other" && !vehicleType) return void toast.error("Type the kind of vehicle");
    const body = {
      vehicleNo: values.vehicleNo.trim(),
      vehicleType: vehicleType || null,
      model: values.model.trim() || null,
      capacity: values.capacity ? Number(values.capacity) : null,
      driverName: values.driverName.trim() || null,
      driverContact: values.driverContact.trim() || null,
      ownerName: values.ownerName.trim() || null,
      ownerContact: values.ownerContact.trim() || null,
      notes: values.notes.trim() || null,
      isActive: values.isActive === "true",
    };
    try {
      if (editingVehicle) {
        await updateVehicle({ id: editingVehicle.id, ...body }).unwrap();
        toast.success("Vehicle updated");
      } else {
        await createVehicle(body).unwrap();
        toast.success("Vehicle added");
      }
      closeModal();
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't save the vehicle"));
    }
  };

  const columns: TableColumn<IVehicle>[] = [
    {
      key: "vehicleNo",
      label: "Vehicle",
      sortValue: (v) => v.vehicleNo,
      render: (v) => (
        <div style={{ display: "flex", flexDirection: "column" }}>
          <strong>{v.vehicleNo}</strong>
          {v.model && <span style={{ fontSize: "0.8rem", color: "var(--erp-text-muted)" }}>{v.model}</span>}
        </div>
      ),
    },
    { key: "type", label: "Type", sortValue: (v) => v.vehicleType, render: (v) => (v.vehicleType ? <Badge tone="info">{v.vehicleType}</Badge> : "—") },
    { key: "capacity", label: "Seats", sortValue: (v) => v.capacity, render: (v) => v.capacity ?? "—" },
    {
      key: "trips",
      label: "Trips",
      render: (v) =>
        v.trips && v.trips.length ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {v.trips.map((t) => (
              <span key={t.id} style={{ fontSize: "0.85rem" }}>{tripLabel(t)}</span>
            ))}
          </div>
        ) : (
          <Badge tone="neutral">No trips yet</Badge>
        ),
    },
    {
      key: "driver",
      label: "Driver",
      render: (v) => (
        <div style={{ display: "flex", flexDirection: "column" }}>
          <strong>{v.driverName || "—"}</strong>
          {v.driverContact && <span style={{ fontSize: "0.8rem", color: "var(--erp-text-muted)" }}>{v.driverContact}</span>}
        </div>
      ),
    },
    {
      key: "owner",
      label: "Owner",
      render: (v) => (
        <div style={{ display: "flex", flexDirection: "column" }}>
          <strong>{v.ownerName || "—"}</strong>
          {v.ownerContact && <span style={{ fontSize: "0.8rem", color: "var(--erp-text-muted)" }}>{v.ownerContact}</span>}
        </div>
      ),
    },
    { key: "status", label: "Status", render: (v) => (v.isActive === false ? <Badge tone="neutral">Not in use</Badge> : <Badge tone="success">In use</Badge>) },
    ...(canEdit
      ? [
          {
            key: "actions",
            label: "",
            render: (v: IVehicle) => (
              <Button type="button" size="sm" variant="outline" onClick={() => openEditModal(v)}>
                Edit
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <Card
      title="Vehicles"
      subtitle="Each vehicle with its type, seats, driver and owner. Its trips and villages are set in Trips & Routes."
      action={canEdit ? <Button type="button" onClick={openCreateModal}>+ Add vehicle</Button> : undefined}
    >
      {isLoading ? (
        <Spinner />
      ) : isError ? (
        <EmptyState title="Couldn't load vehicles" description="Please try refreshing the page." />
      ) : !vehicles || vehicles.length === 0 ? (
        <EmptyState
          title="No vehicles yet"
          description="Add each vehicle (Magic, Cruiser, Bus…), then give it trips in Trips & Routes."
          action={canEdit ? <Button type="button" onClick={openCreateModal}>+ Add vehicle</Button> : undefined}
        />
      ) : (
        <>
          <div className={styles.filterRow}>
            <Select
              label="Vehicle type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              options={[{ label: "All types", value: "" }, ...typesInUse.map((t) => ({ label: t, value: t })), { label: "No type set", value: "-" }]}
            />
          </div>
          <Table columns={columns} data={shown} keyField="id" />
        </>
      )}

      {isModalOpen && (
        <Modal title={editingVehicle ? "Edit vehicle" : "Add vehicle"} onClose={closeModal}>
          <form onSubmit={handleSubmit(onSubmit)}>
            <FormSection title="Vehicle">
              <FormGrid>
                <Input
                  label="Vehicle number"
                  placeholder="e.g. BR 45 A 1234"
                  required
                  error={errors.vehicleNo?.message}
                  {...register("vehicleNo", { required: "Vehicle number is required" })}
                />
                <Select
                  label="Type"
                  placeholder="Choose type"
                  options={[...VEHICLE_TYPES.map((t) => ({ label: t, value: t })), { label: "Other…", value: "Other" }]}
                  {...register("vehicleType")}
                />
                {chosenType === "Other" && <Input label="Other type" placeholder="e.g. Tempo" {...register("otherType")} />}
                <Input label="Model / name" placeholder="e.g. Tata Magic Express" {...register("model")} />
                <Input label="Seats" type="number" placeholder="e.g. 12" hint="Used to warn when a trip has more students than seats" {...register("capacity")} />
                <Select
                  label="Status"
                  options={[
                    { label: "In use", value: "true" },
                    { label: "Not in use", value: "false" },
                  ]}
                  {...register("isActive")}
                />
              </FormGrid>
            </FormSection>
            <FormSection title="Driver and owner">
              <FormGrid>
                <Input label="Driver name" placeholder="e.g. Ramesh Kumar" {...register("driverName")} />
                <Input label="Driver mobile" placeholder="e.g. 98765 43210" {...register("driverContact")} />
                <Input label="Owner name" {...register("ownerName")} />
                <Input label="Owner mobile" {...register("ownerContact")} />
                <Input label="Notes" placeholder="Anything else about this vehicle" style={{ gridColumn: "1 / -1" }} {...register("notes")} />
              </FormGrid>
            </FormSection>
            <div className={styles.formActions}>
              <Button type="button" variant="ghost" onClick={closeModal}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" isLoading={editingVehicle ? isUpdating : isCreating}>
                {editingVehicle ? "Save changes" : "Add vehicle"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </Card>
  );
};

export default VehiclesSection;
