import assert from "node:assert/strict";

import { stableError } from "./activity.ts";
import { errorOf, reportOf, reportsOf } from "./error-report.ts";

const report = { title: "Cleanup failed", detail: "git worktree remove: 3 files are modified", where: "Activity", target: "passe / error-popups" };
assert.deepEqual(reportOf(report), report);
assert.equal(reportOf({ title: "", detail: "x", where: "y" }), undefined);
assert.equal(reportOf({ title: "t", detail: 1, where: "y" }), undefined);
assert.equal(reportOf({ title: "t", detail: "d", where: "w", target: 3 }), undefined);
const carried = { ...report, error: "worktree-cleanup:/x", item: "a1" };
assert.deepEqual(reportOf(carried), carried);
assert.equal(reportOf({ ...report, error: 4 }), undefined);
assert.equal(errorOf(carried), "worktree-cleanup:/x", "a report keeps the error id Activity gave it");
assert.equal(errorOf({ title: "Theme", detail: "line 3 is bad", where: "Settings" }), errorOf({ title: "Theme", detail: "line 9 is bad", where: "Settings" }), "a report without one gets a stable id");

const theme = { title: "Passe is using Macchiato", detail: "theme.json: Unexpected token", where: "Activity", target: "Theme" };
assert.deepEqual(reportsOf([report, theme]), [report, theme]);
assert.deepEqual(reportsOf(report), [report]);
assert.equal(reportsOf([]), undefined);
assert.equal(reportsOf([report, { title: "" }]), undefined);
assert.equal(reportsOf(Array.from({ length: 51 }, () => report)), undefined);
assert.equal(
  stableError("unexpected", "ENOENT: no such file, open '/Users/me/.passe/rounds/20261126-140504-ab12cd34/meta.json' at 12:03"),
  stableError("unexpected", "ENOENT: no such file, open '/Users/me/.passe/rounds/20261127-090000-ffee0011/meta.json' at 09:41"),
);
assert.notEqual(stableError("notice", "worktree is gone"), stableError("notice", "relay would not close"));
assert.equal(stableError("notice", "first line\nsecond line"), "notice:first line");
console.log("ok error reports are checked one by one and keep the error id Activity gave them");
