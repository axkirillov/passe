import "./fixture-workflow-host.ts";
import assert from "node:assert/strict";
import test from "node:test";

import type { Entry, Phase } from "../plugins/workflows/workflow.ts";
import { freshName, listedWorkflows, picks as pickFrom, type Kind } from "./workflow-pick.ts";

const phase = (name: string): Phase => ({ name, agent: "claude", model: "opus", effort: "high", instruction: "" });
const entries: Entry[] = [
  { name: "default", file: "/w/default.yaml", phases: [phase("plan"), phase("build")] },
  { name: "review", file: "/w/review.yaml", phases: [phase("read")] },
  { name: "broken", file: "/w/broken.yaml", why: "line 3: not a phase" },
];

const picks = (listed: Entry[], typed: string, kind: Kind = "workflow") => pickFrom(listedWorkflows(listed), typed, kind);

test("nothing typed lists every workflow, then a new row asking for a name", () => {
  const all = picks(entries, "");
  assert.deepEqual(all.map((p) => p.name), ["default", "review", "broken", ""]);
  assert.deepEqual(all[3], { name: "", says: "type its name above", fresh: true, why: "Type the new workflow's name first." });
});

test("a workflow reads as its phases in order", () => {
  assert.equal(picks(entries, "def")[0].says, "plan → build");
});

test("a workflow that does not parse says why, and carries it", () => {
  const [broken] = picks(entries, "brok");
  assert.equal(broken.says, "line 3: not a phase");
  assert.equal(broken.why, "line 3: not a phase");
});

test("typing filters by name, ignoring case, and offers the typed name as new", () => {
  const found = picks(entries, "  RE ");
  assert.deepEqual(found.map((p) => [p.name, p.fresh]), [["review", false], ["RE", true]]);
  assert.equal(found[1].says, "starts from the feature phases");
  assert.equal(found[1].why, undefined);
});

test("an exact name leaves out the new row", () => {
  assert.deepEqual(picks(entries, "Review").map((p) => p.name), ["review"]);
});

test("a typed name that is not an identifier is offered, but says why it cannot be made", () => {
  const [row] = picks(entries, "two words");
  assert.equal(row.fresh, true);
  assert.equal(row.why, "A workflow name is letters, digits, dashes or underscores.");
  assert.equal(row.says, row.why);
});

test("a new name is trimmed", () => {
  assert.deepEqual(freshName(entries, "  nightly "), { name: "nightly" });
});

test("a new name needs something typed", () => {
  assert.deepEqual(freshName(entries, "   "), { why: "Type the new workflow's name first." });
});

test("a new name must not start with a dash", () => {
  assert.ok("why" in freshName(entries, "-x"));
});

test("a new name must not repeat an existing one in another case", () => {
  assert.deepEqual(freshName(entries, "DEFAULT"), { why: "There is already a workflow called DEFAULT." });
});

test("a theme row says what it says, and a new theme starts from Macchiato", () => {
  const themes = [{ name: "latte", says: "Catppuccin Latte" }, { name: "odd", why: "crust must be a colour" }];
  assert.deepEqual(pickFrom(themes, "", "theme").map((p) => [p.name, p.says]), [["latte", "Catppuccin Latte"], ["odd", "crust must be a colour"], ["", "type its name above"]]);
  const [fresh] = pickFrom(themes, "mocha", "theme");
  assert.deepEqual(fresh, { name: "mocha", says: "starts from Macchiato", fresh: true });
  assert.deepEqual(freshName(themes, "LATTE", "theme"), { why: "There is already a theme called LATTE." });
});

test("the plugin list offers no new plugin, because a plugin is installed, not made here", () => {
  const plugins = [{ name: "done-card", says: "default" }, { name: "login", says: "installed" }];
  assert.deepEqual(pickFrom(plugins, "", "plugin").map((p) => p.name), ["done-card", "login"]);
  assert.deepEqual(pickFrom(plugins, "zzz", "plugin"), []);
});
