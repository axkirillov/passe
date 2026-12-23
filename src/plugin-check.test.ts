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
  const activityTab = await checkPlugin(new URL("../plugins/activity-tab", import.meta.url).pathname);
  assert.ok(activityTab.clean, formatReport(activityTab));
  assert.ok(activityTab.findings.some(one => one.what === "panel (activity)" && one.ok));

  const init = join(home, "config", "init.ts");
  assert.equal((await checkPlugin(init)).clean, false);
  mkdirSync(join(home, "config", "hello"), { recursive: true });
  writeFileSync(join(home, "config", "hello", "index.ts"), 'export const errorAction = { label: "Hide", run: () => ({ ok: true, note: "hidden" }) };');
  writeFileSync(init, 'export default passe => passe.use("./hello");');
  const config = await checkPlugin(init);
  assert.equal(config.clean, true, formatReport(config));
  assert.ok(config.findings.some(one => one.what.startsWith("hello/")));
  writeFileSync(init, 'export default passe => passe.use("./absent");');
  assert.match(formatReport(await checkPlugin(init)), /absent/);
  writeFileSync(init, 'export default () => { throw new Error("broken"); };');
  assert.match(formatReport(await checkPlugin(init)), /broken/);
  writeFileSync(init, 'export default () => {};');
  assert.equal((await checkPlugin(init)).clean, true);
  assert.equal(process.env.RELAY_QUEUE_DIR, join(home, "queue"));

  const clean = write("merge", {
    "package.json": `{"type":"module"}\n`,
    "plugin.json": JSON.stringify({ keys: { merge: "m" } }),
    "line-panel.ts": `import type { LinePanelMount } from "passe/plugin-api";
export const mount: LinePanelMount = (element, api) => api.onLine(line => { element.textContent = line.sessions.map(row => row.worktree).join(", "); });`,
    "index.ts": `
import type { PluginAskCard, PluginCli, PluginIdleCheck, PluginLine, DoneHistory, DoneItem } from "passe/plugin-api";
export const cli: PluginCli = { name: "merge", summary: "ask to merge", run: async (args, passe) => args[0] === "--help" ? 0 : passe.ask({ kind: "merge", message: "Merge?" }) };
export const askCard: PluginAskCard = {
  kind: "merge",
  open: ctx => ({
    face: () => ({ heading: "Merge this?", buttons: [{ id: "merge", label: "Merge", tone: "primary" }, { id: "not-yet", label: "Not yet" }] }),
    press: id => id === "merge" ? ctx.complete(async () => ({ ok: true, note: "merged" }), { title: "Merging", detail: "", doneTitle: "Merged" }) : ctx.decline(),
  }),
};
export const idleCheck: PluginIdleCheck = { nudge: () => ({ after: 60_000, message: "Done?" }) };
export const line: PluginLine = { groups: view => [{ id: "all", title: "all", empty: "nothing", rows: view.sessions.map(one => ({ kind: "session", id: one.sessionId })) }], filters: () => [{ field: "group", label: "Group", foldable: false }] };
const rows: DoneItem[] = [];
export const doneHistory: DoneHistory = { list: () => rows, record: event => { rows.push({ id: String(rows.length), name: event.session.name, doneAt: event.doneAt }); } };
`,
  });
  const report = await checkPlugin(clean);
  assert.equal(report.clean, true, formatReport(report));
  assert.ok(report.findings.some(one => one.what === "line panel"));
  assert.ok(report.findings.some(one => one.what === "askCard (merge) face" && /merge=⌘M/.test(one.detail)), "the card face reports keys from plugin.json");
  assert.ok(report.findings.some(one => one.what === "askCard (merge) press merge"), "every enabled button is pressed");
  assert.ok(report.calls.some(call => call.call === "complete"), "complete is recorded");
  assert.ok(report.calls.some(call => call.call === "decline"), "decline is recorded");
  assert.ok(report.findings.some(one => one.what === "doneHistory.record" && /1 row/.test(one.detail)));
  console.log("ok a clean plugin passes, and its calls to passe are recorded without running");

  const broken = write("broken", {
    "line-panel.js": "export const draw = () => {};",
    "plugin.json": JSON.stringify({ keys: { a: "x", b: "x" } }),
    "index.ts": `
export const askCard = { kind: "broken", open: () => ({ face: () => ({ heading: "", buttons: [] }), press: () => ({ ok: true }) }) };
export const line = { groups: () => [], filters: () => [{ field: "colour", label: "Colour", foldable: false }] };
export const idleCheck = { nudge: () => ({ after: "soon" }) };
export const cli = { name: "Bad Name", summary: "x", run: () => 0 };
export const usage = { read: () => new Promise(() => {}), watch: () => ({ dispose() {} }) };
`,
  });
  const bad = await checkPlugin(broken, { timeoutMs: 200 });
  assert.equal(bad.clean, false);
  const failed = bad.findings.filter(one => !one.ok).map(one => one.what);
  assert.ok(failed.includes("askCard (broken) face"), formatReport(bad));
  assert.ok(failed.includes("line.filters"));
  assert.ok(failed.includes("line panel"));
  assert.ok(failed.includes("idleCheck.nudge"));
  assert.ok(failed.includes("loader"), "a malformed cli is a loader problem");
  assert.ok(bad.findings.some(one => one.what === "usage.read" && !one.ok && /did not settle/.test(one.detail)), "a hook that hangs times out");
  console.log("ok a broken plugin fails with the reason for each export");

  const paned = write("shelf", {
    "plugin.json": JSON.stringify({ pane: { side: "left", order: 1, width: 240, shown: true }, limit: 3 }),
    "settings.schema.json": JSON.stringify({ type: "object", properties: { pane: { type: "object" }, limit: { type: "integer" } } }),
    "shelf.html": "<!DOCTYPE html><title>shelf</title>",
    "index.ts": `
import type { PluginPane, SettingsCheck } from "passe/plugin-api";
export const pane: PluginPane = { page: "shelf.html" };
export const checkSettings: SettingsCheck = value => (value as { limit: number }).limit > 5 ? ["limit must be 5 or less."] : [];
`,
  });
  const shelf = await checkPlugin(paned);
  assert.equal(shelf.clean, true, formatReport(shelf));
  assert.ok(shelf.findings.some(one => one.what === "pane" && /left, order 1, 240 px/.test(one.detail)), formatReport(shelf));
  assert.ok(shelf.findings.some(one => one.what === "settings" && /checkSettings/.test(one.detail)), formatReport(shelf));
  console.log("ok a pane and its settings pass");

  writeFileSync(join(paned, "plugin.json"), JSON.stringify({ pane: { side: "left", order: 1, width: 240, shown: true }, limit: 9 }));
  const tooMany = await checkPlugin(paned);
  assert.ok(tooMany.findings.some(one => one.what === "settings" && !one.ok && /limit must be 5 or less/.test(one.detail)), formatReport(tooMany));

  const lostPane = write("lost", {
    "plugin.json": JSON.stringify({ pane: { side: "up", order: 1, width: 240 }, limit: "three" }),
    "settings.schema.json": JSON.stringify({ type: "object", properties: { limit: { type: "integer" } } }),
    "index.ts": `export const pane = { page: "missing.html" };\n`,
  });
  const lost = await checkPlugin(lostPane);
  const loader = lost.findings.filter(one => one.what === "loader" && !one.ok).map(one => one.detail).join(" ");
  assert.match(loader, /missing\.html does not exist/, formatReport(lost));
  assert.match(loader, /plugin\.json: /, formatReport(lost));
  console.log("ok checkSettings, a missing pane page and settings that break the schema fail");

  for (const bundled of ["handoff", "log"]) {
    const report = await checkPlugin(new URL(`../plugins/${bundled}`, import.meta.url).pathname);
    assert.equal(report.clean, true, formatReport(report));
    assert.ok(report.findings.some(one => one.what === `${bundled}.ts` && one.ok), formatReport(report));
  }
  console.log("ok the handoff and log plugins pass their checks");

  const workflows = await checkPlugin(new URL("../plugins/workflows", import.meta.url).pathname);
  assert.equal(workflows.clean, true, formatReport(workflows));
  assert.deepEqual(workflows.calls, []);
  for (const command of ["phase", "workflow"]) {
    assert.ok(workflows.findings.some(one => one.what === `cli (passe ${command} --help)` && one.ok), formatReport(workflows));
  }

  const tabbed = write("tickets", {
    "package.json": `{"type":"module"}\n`,
    "index.ts": `
import type { PluginPanel } from "passe/plugin-api";
export const panel: PluginPanel = { id: "tickets", title: "Tickets", serve: api => ({ receive: message => { api.send({ seen: message }); return 1; } }) };
`,
    "panel.ts": `
import type { PanelMount } from "passe/plugin-api";
export const mount: PanelMount = (element, api) => { element.textContent = "tickets"; api.count(0); };
`,
  });
  const tickets = await checkPlugin(tabbed);
  assert.equal(tickets.clean, true, formatReport(tickets));
  assert.ok(tickets.findings.some(one => one.what === "panel (tickets)" && /adds a tickets tab/.test(one.detail)), formatReport(tickets));
  assert.ok(tickets.calls.some(call => call.from === "panel.serve" && call.call === "send"), formatReport(tickets));
  console.log("ok a panel plugin passes, and what serve sends is recorded");

  writeFileSync(join(tabbed, "panel.ts"), `import { helper } from "./helper.ts";\nexport function mount(element: HTMLElement) { element.textContent = helper; }\n`);
  const importing = await checkPlugin(tabbed);
  assert.ok(importing.findings.some(one => one.what === "panel (tickets)" && !one.ok && /only import type/.test(one.detail)), formatReport(importing));
  console.log("ok a panel that imports more than types fails");

  const missing = await checkPlugin(join(home, "sources", "nothing"));
  assert.equal(missing.clean, false);
  assert.match(missing.findings[0]!.detail, /no index\.ts/);
  console.log("ok a folder without index.ts fails");

  assert.equal(process.env.RELAY_QUEUE_DIR, join(home, "queue"), "the check restores the task home");
} finally {
  rmSync(home, { recursive: true, force: true });
}
