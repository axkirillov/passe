import assert from "node:assert/strict";
import { readLineFilters } from "./line-filters.ts";
import { lineFilters } from "../plugins/line-filters/index.ts";

const specs = lineFilters({ group: "always", phase: "foldable", harness: "inactive" });
assert.deepEqual(readLineFilters(specs), specs);
assert.throws(() => readLineFilters({}), /list/);
assert.throws(() => readLineFilters([{ ...specs[0], field: "other" }]), /Invalid/);
assert.throws(() => readLineFilters([{ ...specs[0], foldable: "yes" }]), /Invalid/);
assert.throws(() => readLineFilters([...specs, ...specs]), /Repeated/);
