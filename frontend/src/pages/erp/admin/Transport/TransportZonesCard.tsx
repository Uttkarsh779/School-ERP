import { useState } from "react";
import { toast } from "react-toastify";
import { Button, Card, Input, Modal, Select, Table } from "../../../../components/ui";
import {
  useApplyTransportFeeChangeMutation,
  useGetTransportZonesQuery,
  usePreviewTransportFeeChangeMutation,
  type TransportFeeChangeInput,
  type TransportFeeChangePreview,
  type TransportVillage,
  type TransportZone,
} from "../../../../store/api/transport.api";

const getErrorMessage = (err: unknown, fallback: string): string =>
  (err && typeof err === "object" && "data" in err ? (err as { data?: { message?: string } }).data?.message : undefined) || fallback;
const rupees = (n: number) => `₹${Number(n).toLocaleString("en-IN")}`;
// The 1st of next month in India, the usual day a new fee starts.
const nextMonthStart = () => {
  const d = new Date(Date.now() + 5.5 * 3600_000);
  const y = d.getUTCMonth() === 11 ? d.getUTCFullYear() + 1 : d.getUTCFullYear();
  const m = (d.getUTCMonth() + 1) % 12;
  return `${y}-${String(m + 1).padStart(2, "0")}-01`;
};

type PreviewRow = TransportFeeChangePreview["rows"][number] & { key: string };

const box: React.CSSProperties = { border: "1px solid var(--erp-border, #cbd5e1)", borderRadius: 8, padding: "0.6rem 0.75rem", maxHeight: 220, overflowY: "auto", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(12rem, 1fr))", gap: "0.3rem 1rem" };
const muted: React.CSSProperties = { margin: 0, fontSize: "0.85rem", color: "var(--erp-text-muted)" };

// Zones: places with the same fee. Each zone has an "Other place" entry for students whose place
// isn't on the list. The fee of many zones or places can be changed at once.
export const TransportZonesCard = ({ villages, canManage }: { villages: TransportVillage[]; canManage: boolean }) => {
  const { data: zones = [] } = useGetTransportZonesQuery();
  const [open, setOpen] = useState(false);

  return (
    <Card
      title="Transport Zones"
      action={canManage ? <Button size="sm" variant="primary" onClick={() => setOpen(true)}>Change fees…</Button> : undefined}
    >
      <p style={{ ...muted, marginBottom: "0.75rem" }}>
        Places with the same fee are one zone. A new place joins the zone with its fee. A student whose place isn&apos;t on the list is put
        under the zone&apos;s <b>Other place</b> with their place name, so the right fee is billed.
      </p>
      <Table
        keyField="id"
        columns={[
          { key: "number", label: "Zone", render: (z: TransportZone) => <b>Zone {z.number}</b> },
          { key: "monthlyFee", label: "Monthly fee", render: (z: TransportZone) => rupees(z.monthlyFee) },
          {
            key: "villages",
            label: "Places",
            render: (z: TransportZone) => (z.villages.length ? z.villages.map((v) => v.name).join(", ") : <span style={muted}>None now</span>),
          },
          { key: "students", label: "Students", render: (z: TransportZone) => z.students },
          { key: "otherStudents", label: "Other place", render: (z: TransportZone) => z.otherStudents || "—" },
        ]}
        data={zones}
      />
      {open && <FeeChangeModal zones={zones} villages={villages.filter((v) => !v.isOther)} onClose={() => setOpen(false)} />}
    </Card>
  );
};

const FeeChangeModal = ({ zones, villages, onClose }: { zones: TransportZone[]; villages: TransportVillage[]; onClose: () => void }) => {
  const [scope, setScope] = useState<TransportFeeChangeInput["scope"]>("ALL");
  const [zoneIds, setZoneIds] = useState<number[]>([]);
  const [villageIds, setVillageIds] = useState<number[]>([]);
  const [mode, setMode] = useState<TransportFeeChangeInput["mode"]>("AMOUNT");
  const [value, setValue] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(nextMonthStart());
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<TransportFeeChangePreview | null>(null);
  const [runPreview, { isLoading: previewing }] = usePreviewTransportFeeChangeMutation();
  const [apply, { isLoading: applying }] = useApplyTransportFeeChangeMutation();

  const input = (): TransportFeeChangeInput => ({ scope, zoneIds, villageIds, mode, value: Number(value), effectiveDate });
  // Any change to the form makes an old preview stale.
  const touch = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPreview(null);
  };
  const toggle = (list: number[], set: (v: number[]) => void, id: number) => touch(set)(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const handlePreview = async () => {
    try {
      setPreview(await runPreview(input()).unwrap());
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't work out the new fees"));
    }
  };
  const handleApply = async () => {
    try {
      const r = await apply(input()).unwrap();
      toast.success(r.message);
      onClose();
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't change the fees"));
    }
  };

  const changed = preview?.rows.filter((r) => r.newFee !== r.oldFee) ?? [];
  const shownVillages = villages.filter((v) => v.name.toLowerCase().includes(search.toLowerCase().trim()));

  return (
    <Modal title="Change transport fees" onClose={onClose}>
      <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        <Select
          label="Change the fee of"
          value={scope}
          onChange={(e) => touch(setScope)(e.target.value as TransportFeeChangeInput["scope"])}
          options={[
            { label: "All zones (every place)", value: "ALL" },
            { label: "Chosen zones", value: "ZONES" },
            { label: "Chosen places only", value: "VILLAGES" },
          ]}
        />
        {scope === "ZONES" && (
          <div style={box}>
            {zones.map((z) => (
              <label key={z.id} style={{ display: "flex", gap: "0.4rem", alignItems: "center", fontSize: "0.88rem" }}>
                <input type="checkbox" checked={zoneIds.includes(z.id)} onChange={() => toggle(zoneIds, setZoneIds, z.id)} />
                {z.label}
              </label>
            ))}
          </div>
        )}
        {scope === "VILLAGES" && (
          <>
            <Input placeholder="Search places…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <div style={box}>
              {shownVillages.map((v) => (
                <label key={v.id} style={{ display: "flex", gap: "0.4rem", alignItems: "center", fontSize: "0.88rem" }}>
                  <input type="checkbox" checked={villageIds.includes(v.id)} onChange={() => toggle(villageIds, setVillageIds, v.id)} />
                  {v.name} ({rupees(v.monthlyFee)})
                </label>
              ))}
            </div>
            <p style={muted}>{villageIds.length} chosen. A place whose fee changes moves to the zone with its new fee (or a new zone).</p>
          </>
        )}
        <div className="erp-stack-sm" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
          <Select
            label="How"
            value={mode}
            onChange={(e) => touch(setMode)(e.target.value as TransportFeeChangeInput["mode"])}
            options={[
              { label: "Add rupees (₹)", value: "AMOUNT" },
              { label: "Add percent (%)", value: "PERCENT" },
              { label: "Set a new fee (₹)", value: "SET" },
            ]}
          />
          <Input
            label={mode === "PERCENT" ? "Percent *" : mode === "SET" ? "New monthly fee (₹) *" : "Rupees *"}
            type="number"
            value={value}
            onChange={(e) => touch(setValue)(e.target.value)}
            placeholder={mode === "PERCENT" ? "e.g. 10" : "e.g. 50"}
          />
        </div>
        <Input
          label="New fee starts on *"
          type="date"
          value={effectiveDate}
          onChange={(e) => touch(setEffectiveDate)(e.target.value)}
          hint="Fees are rounded to the nearest ₹10. Use a minus amount to lower fees. Bills already made don't change."
        />

        {preview && (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            <Table
              keyField="key"
              columns={[
                {
                  key: "name",
                  label: preview.rows[0]?.kind === "VILLAGE" ? "Place" : "Zone",
                  render: (r: PreviewRow) => (
                    <span>
                      <b>{r.name}</b>
                      {r.places.length > 0 && <span style={{ ...muted, display: "block" }}>{r.places.join(", ")}</span>}
                    </span>
                  ),
                },
                { key: "oldFee", label: "Now", render: (r: PreviewRow) => rupees(r.oldFee) },
                { key: "newFee", label: "New", render: (r: PreviewRow) => <b>{rupees(r.newFee)}</b> },
                ...(preview.rows[0]?.kind === "VILLAGE"
                  ? [{ key: "newZone", label: "Moves to", render: (r: PreviewRow) => r.newZone ?? "—" }]
                  : []),
              ]}
              data={preview.rows.map((r) => ({ ...r, key: `${r.kind}${r.id}` }))}
            />
            {preview.alreadyBilled > 0 && (
              <p style={{ ...muted, color: "var(--erp-warning, #b45309)" }}>
                {preview.alreadyBilled} student{preview.alreadyBilled === 1 ? " has" : "s have"} transport already billed from that month. Those bills stay at the
                old fee.
              </p>
            )}
            {!changed.length && <p style={muted}>Nothing would change.</p>}
          </div>
        )}

        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: "0.5rem" }}>
          <Button variant="outline" type="button" onClick={onClose}>Cancel</Button>
          {!preview ? (
            <Button variant="primary" onClick={handlePreview} isLoading={previewing} disabled={!value || !effectiveDate}>
              Show new fees
            </Button>
          ) : (
            <Button variant="primary" onClick={handleApply} isLoading={applying} disabled={!changed.length}>
              Apply to {changed.length} {preview.rows[0]?.kind === "VILLAGE" ? "place" : "zone"}{changed.length === 1 ? "" : "s"}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
};
