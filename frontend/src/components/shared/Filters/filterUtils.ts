import type { SelectOption } from "../../ui";
import { CATEGORY_LABEL } from "../../../store/api/staffPayroll.api";

/** Case-insensitive "contains" over any of the given fields. Empty query matches everything. */
export const matchText = (q: string, ...fields: Array<string | null | undefined>) => {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return fields.some((f) => !!f && f.toLowerCase().includes(needle));
};

/** Role options built from the categories actually present in the rows. */
export const categoryOptions = (rows: Array<{ category?: string | null }>): SelectOption[] => {
  const seen = [...new Set(rows.map((r) => r.category).filter((c): c is string => !!c))];
  return [{ label: "All roles", value: "" }, ...seen.sort((a, b) => (CATEGORY_LABEL[a] ?? a).localeCompare(CATEGORY_LABEL[b] ?? b)).map((c) => ({ label: CATEGORY_LABEL[c] ?? c, value: c }))];
};
