import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-plugin-check-test-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { checkPlugin, formatReport } = await import("./plugin-check.ts");

const write = (name: string, files: Record<string, string>) => {
  const dir = join(home, "sources", name);
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  return dir;
};

try {
  const clean = write("merge", {
    "package.json": `{"type":"module"}\n`,
    "plugin.json": JSON.stringify({ keys: { merge: "m" } }),
    "index.ts": `
import type { PluginAskCard, PluginCli, PluginIdleCheck, PluginLineFilters, DoneHistory, DoneItem } from "passe/plugin-api";
export const cli: PluginCli = { name: "merge", summary: "ask to merge", run: async (args, passe) => args[0] === "--help" ? 0 : passe.ask({ kind: "merge", message: "Merge?" }) };
export const askCard: PluginAskCard = {
  kind: "merge",
  open: ctx => ({
    face: () => ({ heading: "Merge this?", buttons: [{ id: "merge", label: "Merge", tone: "primary" }, { id: "not-yet", label: "Not yet" }] }),
    press: id => id === "merge" ? ctx.complete(async () => ({ ok: true, note: "merged" }), { title: "Merging", detail: "", doneTitle: "Merged" }) : ctx.decline(),
  }),
};
export const idleCheck: PluginIdleCheck = { nudge: () => ({ after: 60_000, message: "Done?" }) };
export const lineFilters: PluginLineFilters = () => [{ field: "group", label: "Group", foldable: false }];
const rows: DoneItem[] = [];
export const doneHistory: DoneHistory = { list: () => rows, record: event => { rows.push({ id: String(rows.length), name: event.session.name, doneAt: event.doneAt }); } };
`,
  });
  const report = await checkPlugin(clean);
  assert.equal(report.clean, true, formatReport(report));
  assert.ok(report.findings.some(one => one.what === "askCard (merge) face" && /merge=⌘M/.test(one.detail)), "the card face reports keys from plugin.json");
  assert.ok(report.findings.some(one => one.what === "askCard (merge) press merge"), "every enabled button is pressed");
  assert.ok(report.calls.some(call => call.call === "complete"), "complete is recorded");
  assert.ok(report.calls.some(call => call.call === "decline"), "decline is recorded");
  assert.ok(report.findings.some(one => one.what === "doneHistory.record" && /1 row/.test(one.detail)));
  console.log("ok a clean plugin passes, and its calls to passe are recorded without running");

  const broken = write("broken", {
    "plugin.json": JSON.stringify({ keys: { a: "x", b: "x" } }),
    "index.ts": `
export const askCard = { kind: "broken", open: () => ({ face: () => ({ heading: "", buttons: [] }), press: () => ({ ok: true }) }) };
export const lineFilters = () => [{ field: "colour", label: "Colour", foldable: false }];
export const idleCheck = { nudge: () => ({ after: "soon" }) };
export const cli = { name: "Bad Name", summary: "x", run: () => 0 };
export const usage = { read: () => new Promise(() => {}), watch: () => ({ dispose() {} }) };
`,
  });
  const bad = await checkPlugin(broken, { timeoutMs: 200 });
  assert.equal(bad.clean, false);
  const failed = bad.findings.filter(one => !one.ok).map(one => one.what);
  assert.ok(failed.includes("askCard (broken) face"), formatReport(bad));
  assert.ok(failed.includes("lineFilters"));
  assert.ok(failed.includes("idleCheck.nudge"));
  assert.ok(failed.includes("loader"), "a malformed cli is a loader problem");
  assert.ok(bad.findings.some(one => one.what === "usage.read" && !one.ok && /did not settle/.test(one.detail)), "a hook that hangs times out");
  console.log("ok a broken plugin fails with the reason for each export");

  const missing = await checkPlugin(join(home, "sources", "nothing"));
  assert.equal(missing.clean, false);
  assert.match(missing.findings[0]!.detail, /no index\.ts/);
  console.log("ok a folder without index.ts fails");

  assert.equal(process.env.RELAY_QUEUE_DIR, join(home, "queue"), "the check restores the task home");
} finally {
  rmSync(home, { recursive: true, force: true });
}
