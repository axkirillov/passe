import assert from "node:assert/strict";
import { lineFilters } from "./index.ts";

assert.deepEqual(lineFilters(), [{ field: "group", label: "Group", foldable: false }]);
assert.deepEqual(lineFilters({ group: "always", phase: "foldable", status: "inactive" }), [
  { field: "group", label: "Group", foldable: false },
  { field: "workflow.phase", label: "Phase", foldable: true },
]);
assert.deepEqual(lineFilters({ model: "foldable", harness: "always", status: "always", workflow: "foldable" }).map(f => f.field), ["model", "agent", "status", "workflow.name"]);
assert.throws(() => lineFilters({ phase: true }), /phase must be/);
assert.throws(() => lineFilters({ typo: "always" }), /Unknown Line filter/);
