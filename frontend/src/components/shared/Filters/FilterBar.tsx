import type { ReactNode } from "react";
import { Button, Input, Select } from "../../ui";
import type { SelectOption } from "../../ui";

// A small search + filter row used across staff attendance, payroll and substitution.

export interface FilterDef {
  key: string;
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (v: string) => void;
  width?: number;
}

interface Props {
  search: string;
  onSearch: (v: string) => void;
  placeholder?: string;
  filters?: FilterDef[];
  shown?: number;
  total?: number;
  children?: ReactNode;
}

const FilterBar = ({ search, onSearch, placeholder = "Search name or code", filters = [], shown, total, children }: Props) => {
  const active = !!search.trim() || filters.some((f) => f.value !== "");
  const clear = () => {
    onSearch("");
    filters.forEach((f) => f.onChange(""));
  };
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", alignItems: "flex-end" }}>
      <div style={{ width: 240, maxWidth: "100%" }}>
        <Input label="Search" type="search" placeholder={placeholder} value={search} onChange={(e) => onSearch(e.target.value)} />
      </div>
      {filters.map((f) => (
        <div key={f.key} style={{ width: f.width ?? 170, maxWidth: "100%" }}>
          <Select label={f.label} value={f.value} options={f.options} onChange={(e) => f.onChange(e.target.value)} />
        </div>
      ))}
      {children}
      {active && (
        <Button variant="ghost" size="sm" onClick={clear}>
          Clear
        </Button>
      )}
      {active && shown !== undefined && total !== undefined && (
        <span style={{ fontSize: "0.85rem", color: "var(--erp-text-muted, #6b7280)", paddingBottom: "0.55rem" }}>
          Showing {shown} of {total}
        </span>
      )}
    </div>
  );
};

export default FilterBar;
