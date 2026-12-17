const fields = ["group", "workflow.phase", "workflow.name", "status", "agent", "model"] as const;
export type LineFilterField = typeof fields[number];
export type LineFilter = { field: LineFilterField; label: string; foldable: boolean };

export function readLineFilters(value: unknown): LineFilter[] {
  if (!Array.isArray(value)) throw new Error("lineFilters must return a list of filters.");
  const seen = new Set<string>();
  return value.map((spec: Partial<LineFilter> | null) => {
    if (!spec || !spec.field || !fields.includes(spec.field) || typeof spec.label !== "string" || !spec.label.trim() || typeof spec.foldable !== "boolean") throw new Error("Invalid lineFilters entry: expected a supported field, label and foldable flag.");
    if (seen.has(spec.field)) throw new Error(`Repeated Line filter: ${spec.field}.`);
    seen.add(spec.field);
    return { field: spec.field, label: spec.label, foldable: spec.foldable };
  });
}
