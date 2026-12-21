import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-plugins-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const {
  activityPluginsIn,
  askCardIn,
  bundledAskCards,
  bundledCompose,
  cliCommandIn,
  composeCardIn,
  errorActionIn,
  lineNavigationActionOf,
  lineNavigationEventOf,
  bundledLine,
  bundledRowActions,
  rowActionsIn,
  rowMenuOf,
  stockLine,
  lineGroupsOf,
  lineIn,
  lineNavigationKeysOf,
  lineNavigationStateOf,
  senderOf,
  loadPlugins,
  offeredOf,
  pluginsDir,
  pullRequestsIn,
  pluginSkillDirs,
  pluginsStamp,
  settingsEditorIn,
  workflowsIn,
  keyed,
  commandSourcesIn,
  paletteProvider,
} = await import("./plugins.ts");

const dir = pluginsDir();
const plugin = (name: string, source: string) => {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, "index.ts"), source);
};

try {
  assert.equal(dir, join(home, "task", "plugins"));
  assert.deepEqual(await loadPlugins(), { plugins: [], problems: [] }, "no plugins folder means no plugins");
  assert.deepEqual(pluginSkillDirs(), []);
  const none = errorActionIn(await loadPlugins());
  assert.equal(none.ok, false);
  assert.match(!none.ok ? none.why : "", /no plugin in .* offers an error action/);

  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
  plugin("fixer", `export const errorAction = { label: "fix", key: "f", run: (reports: unknown[], passe: { taskHome: string }) => ({ ok: true, worktree: passe.taskHome, dir: "d", task: String(reports.length), pane: "p" }) };\n`);
  plugin("quiet", `export const nothing = 1;\n`);
  plugin(".hidden", `throw new Error("a dot folder is not loaded");\n`);
  mkdirSync(join(dir, "empty"));

  const loaded = await loadPlugins();
  assert.deepEqual(loaded.problems, []);
  assert.deepEqual(loaded.plugins.map((one) => one.name), ["fixer", "quiet"], "folders without index.ts and dot folders are skipped");
  assert.equal(loaded.plugins[1].errorAction, undefined);
  const found = errorActionIn(loaded);
  if (!found.ok) throw new Error(found.why);
  assert.equal(found.plugin.name, "fixer");
  assert.equal(found.plugin.dir, join(dir, "fixer"));
  assert.deepEqual(offeredOf(found.action), { label: "fix", key: "f" });
  assert.deepEqual(await found.action.run([], { taskHome: "/t", startTask: async () => ({ ok: false, why: "unused" }) }), { ok: true, worktree: "/t", dir: "d", task: "0", pane: "p" });
  console.log("ok a plugin folder with index.ts is loaded and its error action offered");

  const entry = join(dir, "fixer", "index.ts");
  writeFileSync(entry, `export const errorAction = { label: "mend", run: () => ({ ok: false, why: "x" }) };\n`);
  const later = new Date(Date.now() + 5_000);
  utimesSync(entry, later, later);
  const edited = errorActionIn(await loadPlugins());
  if (!edited.ok) throw new Error(edited.why);
  assert.deepEqual(offeredOf(edited.action), { label: "mend" }, "an edited plugin loads again without a restart");
  console.log("ok an edited plugin is loaded again");

  plugin("merge", `
export const pullRequests = () => [{ number: 42, url: "https://example.test/pull/42" }];
export const cli = { name: "merge", summary: "ask to merge", run: () => 0 };
export const askCard = { kind: "merge", open: () => ({ face: () => ({ heading: "Merge?", buttons: [] }), press: () => ({ ok: true }) }) };
`);
  mkdirSync(join(dir, "merge", "skills", "merge"), { recursive: true });
  writeFileSync(join(dir, "merge", "skills", "merge", "SKILL.md"), "# merge\n");
  mkdirSync(join(dir, "merge", ".claude-plugin"), { recursive: true });
  writeFileSync(join(dir, "merge", ".claude-plugin", "plugin.json"), JSON.stringify({ name: "merge" }));

  const withMerge = await loadPlugins();
  assert.deepEqual(withMerge.problems, []);
  assert.equal(pullRequestsIn(withMerge)?.({ sessionId: "agent" }, home)[0]?.number, 42);
  const cli = cliCommandIn(withMerge, "merge");
  assert.equal(cli.ok, true);
  if (cli.ok) assert.equal(cli.cli.summary, "ask to merge");
  const card = askCardIn(withMerge, "merge");
  assert.equal(card.ok, true);
  if (card.ok) assert.equal(card.plugin.name, "merge");
  assert.deepEqual(pluginSkillDirs(), [{
    name: "merge",
    pluginDir: join(dir, "merge"),
    skillsDir: join(dir, "merge", "skills"),
  }]);
  console.log("ok a plugin can export cli, askCard, and skills");

  assert.equal(workflowsIn(withMerge), undefined, "without a plugin nothing provides workflows");
  const flows = `{ list: () => [], start: () => { throw new Error("x"); }, starting: () => undefined, firstLaunch: () => undefined, handoff: () => undefined, canRetire: () => false, tick: async () => [], endPhase: async () => ({}), retry: () => ({}), bind() {}, definition() {}, lock() {}, migrate() {}, inventory: () => ({ workflows: [] }), wake() {}, woken() {}, recover() {}, exited() {}, retire() {}, choose() {}, archive() {}, history() {}, line: (line: unknown) => line, activity: () => [], act: () => false, dismiss: () => false, settings: { says: "s", path: () => "", read: () => ({ why: "x" }), blank: () => "", check: async () => [], save: () => ({ ok: true }), rename: () => ({ ok: false, why: "x" }), revisions: () => [], revision: async () => "" } }`;
  plugin("flows", `
export const workflows = ${flows};
export const cli = [{ name: "phase", summary: "end a phase", run: () => 0 }, { name: "workflow", summary: "retry", run: () => 1 }];
`);
  const withFlows = await loadPlugins();
  assert.deepEqual(withFlows.problems, []);
  assert.equal(workflowsIn(withFlows)?.plugin.name, "flows");
  const phase = cliCommandIn(withFlows, "phase");
  const retry = cliCommandIn(withFlows, "workflow");
  assert.equal(phase.ok && phase.cli.summary, "end a phase");
  assert.equal(retry.ok && retry.cli.summary, "retry");
  plugin("flows-too", `export const workflows = ${flows};\n`);
  const twice = await loadPlugins();
  assert.deepEqual(twice.problems, ["more than one plugin provides workflows: flows, flows-too."]);
  assert.equal(workflowsIn(twice), undefined, "two providers mean none is used");
  rmSync(join(dir, "flows-too"), { recursive: true });
  plugin("flows-bad", `export const workflows = { list: () => [] };\nexport const cli = [{ name: "x", summary: "x", run: () => 0 }, { name: "x", summary: "y", run: () => 0 }];\n`);
  const broken = await loadPlugins();
  assert.ok(broken.problems.includes("plugin flows-bad: workflows needs a start function."));
  assert.ok(broken.problems.includes(`plugin flows-bad: cli names "passe x" twice.`));
  rmSync(join(dir, "flows"), { recursive: true });
  rmSync(join(dir, "flows-bad"), { recursive: true });
  console.log("ok a plugin can export workflows and a list of commands; only one may provide workflows");

  const bundledDone = askCardIn(withMerge, "done", bundledAskCards());
  assert.equal(bundledDone.ok && bundledDone.plugin.name, "done-card", "passe falls back to its own Done card");
  plugin("my-done", `export const askCard = { kind: "done", open: () => ({ face: () => ({ heading: "Finished?", buttons: [] }), press: () => ({ ok: true }) }) };`);
  writeFileSync(join(dir, "my-done", "plugin.json"), JSON.stringify({ keys: { done: "f" } }));
  const replaced = askCardIn(await loadPlugins(), "done", bundledAskCards());
  assert.equal(replaced.ok && replaced.plugin.name, "my-done", "an installed Done card replaces the bundled one");
  assert.deepEqual(replaced.ok && replaced.plugin.keys, { done: "f" });
  plugin("other-done", `export const askCard = { kind: "done", open: () => ({}) };`);
  const twoDone = askCardIn(await loadPlugins(), "done", bundledAskCards());
  assert.equal(twoDone.ok ? "" : twoDone.why, 'more than one plugin handles "done" cards: my-done, other-done.');
  rmSync(join(dir, "other-done"), { recursive: true });
  writeFileSync(join(dir, "my-done", "plugin.json"), JSON.stringify({ keys: { done: "ff" } }));
  const badKeys = await loadPlugins();
  assert.deepEqual(badKeys.problems, ["plugin my-done: keys.done must be one lowercase letter or digit."]);
  assert.equal(badKeys.plugins.find(p => p.name === "my-done")?.keys, undefined);
  writeFileSync(join(dir, "my-done", "plugin.json"), "{");
  assert.match((await loadPlugins()).problems.join("\n"), /plugin my-done: plugin.json is not JSON/);
  rmSync(join(dir, "my-done"), { recursive: true });
  console.log("ok passe ships a Done card that an installed one replaces, with keys read from plugin.json");

  assert.equal(paletteProvider(await loadPlugins()).name, "palette", "passe falls back to its own palette");
  assert.deepEqual(commandSourcesIn(await loadPlugins()).map(source => [source.name, source.commands.map(c => c.id), source.keys]), [["palette", ["palette"], { palette: ["Cmd+P"] }]]);
  plugin("notes", `export const commands = [{ id: "standup", name: "Standup", run: () => ({ ok: true }) }];`);
  writeFileSync(join(dir, "notes", "plugin.json"), JSON.stringify({ commands: { standup: ["Cmd+J"] } }));
  const withNotes = await loadPlugins();
  assert.deepEqual(withNotes.problems, []);
  assert.deepEqual(commandSourcesIn(withNotes).map(source => [source.name, source.keys]), [["palette", { palette: ["Cmd+P"] }], ["notes", { standup: ["Cmd+J"] }]]);
  plugin("my-palette", `export const palette = { rows: (all) => all.map(c => ({ id: c.id })) };`);
  writeFileSync(join(dir, "my-palette", "plugin.json"), JSON.stringify({ letters: {} }));
  const replacedPalette = await loadPlugins();
  assert.equal(paletteProvider(replacedPalette).name, "my-palette", "an installed palette replaces the bundled one");
  assert.deepEqual(paletteProvider(replacedPalette).settings, { letters: {} });
  assert.deepEqual(commandSourcesIn(replacedPalette).map(source => source.name), ["notes"], "the bundled palette's ⌘P goes with it");
  plugin("other-palette", `export const palette = { rows: () => [] };`);
  assert.equal(paletteProvider(await loadPlugins()).problem, "more than one plugin provides the palette: my-palette, other-palette.");
  plugin("bad-commands", `export const commands = { id: "x" }; export const palette = {};`);
  writeFileSync(join(dir, "notes", "plugin.json"), JSON.stringify({ commands: { standup: "j" } }));
  const badCommands = await loadPlugins();
  assert.deepEqual(badCommands.problems, [
    "plugin bad-commands: commands must be an array.",
    "plugin bad-commands: palette needs a rows function.",
    "plugin notes: commands.standup in plugin.json must be a list of keys.",
  ]);
  for (const name of ["notes", "my-palette", "other-palette", "bad-commands"]) rmSync(join(dir, name), { recursive: true });
  console.log("ok plugins register commands with keys from plugin.json, and an installed palette replaces passe's");

  const builtIn = composeCardIn(await loadPlugins());
  assert.equal(builtIn.plugin, "compose");
  assert.equal(builtIn.page, undefined, "passe draws its own new task card when no plugin offers one");
  assert.deepEqual(builtIn.keys, bundledCompose.composeKeys);
  assert.deepEqual(builtIn.keys["open-task"], ["Cmd+N"]);
  plugin("my-compose", `export const composeCard = { page: "card.html" };`);
  assert.match((await loadPlugins()).problems.join("\n"), /plugin my-compose: composeCard.page card.html does not exist/);
  writeFileSync(join(dir, "my-compose", "card.html"), "<!doctype html>");
  const noKeys = composeCardIn(await loadPlugins());
  assert.equal(noKeys.page, join(dir, "my-compose", "card.html"), "an installed new task card replaces passe's page");
  assert.deepEqual(noKeys.keys, {}, "and without keys in its plugin.json it has none");
  writeFileSync(join(dir, "my-compose", "plugin.json"), JSON.stringify({ keys: { "open-task": ["Cmd+T"], start: ["Ctrl+J"] } }));
  assert.deepEqual(composeCardIn(await loadPlugins()).keys, { "open-task": ["Cmd+T"], start: ["Ctrl+J"] });
  writeFileSync(join(dir, "my-compose", "plugin.json"), JSON.stringify({ keys: { launch: ["Cmd+T"] } }));
  const badCompose = await loadPlugins();
  assert.match(badCompose.problems.join("\n"), /plugin my-compose: keys: launch is not one of open-task/);
  assert.deepEqual(composeCardIn(badCompose).keys, {});
  plugin("outside", `export const composeCard = { page: "../my-compose/card.html" };`);
  assert.match((await loadPlugins()).problems.join("\n"), /plugin outside: composeCard.page must stay inside the plugin's folder/);
  rmSync(join(dir, "outside"), { recursive: true });
  plugin("second-compose", `export const composeCard = { page: "card.html" };`);
  writeFileSync(join(dir, "second-compose", "card.html"), "<!doctype html>");
  const twoCompose = composeCardIn(await loadPlugins());
  assert.equal(twoCompose.page, undefined);
  assert.equal(twoCompose.trouble, "more than one plugin offers the new task card: my-compose, second-compose. Passe shows its own.");
  rmSync(join(dir, "second-compose"), { recursive: true });
  rmSync(join(dir, "my-compose"), { recursive: true });
  console.log("ok passe ships the new task card, an installed plugin replaces its page, and its keys come from that plugin's plugin.json");

  mkdirSync(join(dir, "done-card"), { recursive: true });
  writeFileSync(join(dir, "done-card", "plugin.json"), JSON.stringify({ keys: { "not-done": "n" } }));
  const own = askCardIn(await loadPlugins(), "done", bundledAskCards());
  assert.equal(own.ok && own.plugin.name, "done-card", "a folder with only plugin.json does not replace the default plugin");
  assert.deepEqual(own.ok && own.plugin.keys, { done: "d", end: "d", "not-done": "n" });
  rmSync(join(dir, "done-card"), { recursive: true });
  console.log("ok a plugin.json alone gives settings to the default plugin of that name");

  plugin("schemed", `export const checkSettings = (value) => value.size > 3 ? ["size is too big."] : [];`);
  writeFileSync(join(dir, "schemed", "settings.schema.json"), JSON.stringify({ type: "object", additionalProperties: false, properties: { size: { type: "number" } } }));
  writeFileSync(join(dir, "schemed", "plugin.json"), JSON.stringify({ size: 2 }));
  const schemed = (await loadPlugins()).plugins.find(p => p.name === "schemed");
  assert.deepEqual(schemed?.settings?.schema, { type: "object", additionalProperties: false, properties: { size: { type: "number" } } });
  assert.deepEqual(await schemed?.settings?.check?.({ size: 5 }), ["size is too big."]);
  writeFileSync(join(dir, "schemed", "plugin.json"), JSON.stringify({ size: "big", colour: 1 }));
  assert.deepEqual((await loadPlugins()).problems, ["plugin schemed: plugin.json: The settings must NOT have additional properties (colour). size must be number."]);
  writeFileSync(join(dir, "schemed", "settings.schema.json"), JSON.stringify({ type: "nonsense" }));
  assert.match((await loadPlugins()).problems.join("\n"), /plugin schemed: settings.schema.json is not a valid JSON Schema/);
  rmSync(join(dir, "schemed", "settings.schema.json"));
  assert.deepEqual((await loadPlugins()).problems, ["plugin schemed: checkSettings needs a settings.schema.json beside index.ts."]);
  rmSync(join(dir, "schemed"), { recursive: true });
  console.log("ok a plugin's settings.schema.json checks its plugin.json when it loads");

  const face = { heading: "Merge?", buttons: [{ id: "merge", label: "Merge", key: "m" }, { id: "diff", label: "Diff" }, { id: "open", label: "Open" }] };
  assert.deepEqual(keyed(face, undefined).buttons.map(b => b.key), [undefined, undefined, undefined], "a letter in code is ignored");
  assert.deepEqual(keyed(face, { diff: "d", open: "o" }).buttons.map(b => b.key), [undefined, "d", "o"]);
  const clash = keyed(face, { merge: "m", diff: "m" });
  assert.deepEqual(clash.buttons.map(b => b.key), ["m", undefined, undefined]);
  assert.equal(clash.trouble, "diff and merge both use ⌘M in plugin.json; only merge has it.");
  console.log("ok card letters come only from the plugin's keys, and a clash keeps the first");

  plugin("old-line", `export const lineFilters = () => [];\nexport const lineSwitcher = () => [];`);
  assert.deepEqual((await loadPlugins()).problems, [
    "plugin old-line: lineFilters is now a setting of the line plugin; see plugins/line/README.md.",
    "plugin old-line: Switch to is now the switchTo setting of the row-actions plugin; see plugins/row-actions/README.md.",
  ]);
  rmSync(join(dir, "old-line"), { recursive: true });
  console.log("ok a plugin that still exports a retired line capability is told where it went");

  plugin("group-action", `export const lineButton = { group: "working", label: "Do it", run: () => ({ ok: true, note: "done" }) };`);
  assert.equal((await loadPlugins()).plugins.find(p => p.name === "group-action")?.lineButton?.label, "Do it");
  plugin("bad-button", `export const lineButton = { group: "", label: "Do it" };`);
  const invalidButton = await loadPlugins();
  assert.match(invalidButton.problems.join("\n"), /lineButton.group/);
  assert.equal(invalidButton.plugins.find(p => p.name === "bad-button")?.lineButton, undefined);
  rmSync(join(dir, "bad-button"), { recursive: true });

  plugin("bad-card", `
export const cli = { name: "BadName", summary: "x", run: () => 0 };
export const askCard = { kind: "Done", open: () => ({}) };
export const activity = { onPost: "nope" };
`);
  plugin("empty-activity", `export const activity = {};\n`);
  const invalidCard = await loadPlugins();
  assert.deepEqual(invalidCard.problems, [
    "plugin bad-card: cli.name must be lowercase letters, digits, and hyphens, starting with a letter.",
    'plugin bad-card: askCard.kind must be lowercase letters, digits, and hyphens, starting with a letter.',
    "plugin bad-card: activity.onPost must be a function.",
    "plugin empty-activity: activity needs at least one of onReady, onPost, onAction, onDismiss, onErrorHandled, onTaskDone.",
  ]);
  rmSync(join(dir, "bad-card"), { recursive: true });
  rmSync(join(dir, "empty-activity"), { recursive: true });
  console.log("ok invalid cli names, askCard kinds, and malformed activity exports are reported as problems");

  plugin("ledger-a", `export const activity = { onReady: () => {}, onAction: () => {} };\n`);
  plugin("ledger-b", `export const activity = { onPost: (u: unknown) => u };\n`);
  const withActivity = await loadPlugins();
  assert.deepEqual(withActivity.problems, []);
  assert.deepEqual(activityPluginsIn(withActivity).map((one) => one.plugin.name), ["ledger-a", "ledger-b"]);
  rmSync(join(dir, "ledger-a"), { recursive: true });
  rmSync(join(dir, "ledger-b"), { recursive: true });
  console.log("ok multiple plugins can export activity hooks");

  plugin("broken", `throw new Error("boom");\n`);
  plugin("unlabelled", `export const errorAction = { run: () => ({ ok: false, why: "x" }) };\n`);
  plugin("shouting", `export const errorAction = { label: "go", key: "G", run: () => ({ ok: false, why: "x" }) };\n`);
  plugin("lazy", `export const errorAction = { label: "go" };\n`);
  const troubled = await loadPlugins();
  assert.deepEqual(troubled.problems, [
    "plugin broken did not load: boom",
    "plugin lazy: errorAction needs a run function.",
    "plugin shouting: errorAction's key must be one lowercase letter.",
    "plugin unlabelled: errorAction needs a label.",
  ]);
  assert.deepEqual(troubled.plugins.filter((one) => one.errorAction).map((one) => one.name), ["fixer"], "a plugin with a bad errorAction offers nothing");
  console.log("ok a plugin that does not load, or offers a bad action, becomes a problem");

  plugin("second", `export const errorAction = { label: "triage", run: () => ({ ok: false, why: "x" }) };\n`);
  const two = errorActionIn(await loadPlugins());
  assert.deepEqual(two, { ok: false, why: "more than one plugin offers an error action: fixer, second." });
  rmSync(join(dir, "fixer"), { recursive: true });
  rmSync(join(dir, "second"), { recursive: true });
  const onlyProblems = errorActionIn(await loadPlugins());
  assert.deepEqual(onlyProblems, { ok: false, why: "plugin broken did not load: boom" }, "with no action, the first problem says why");
  console.log("ok two plugins offering an error action are refused");

  rmSync(join(dir, "broken"), { recursive: true });
  rmSync(join(dir, "unlabelled"), { recursive: true });
  rmSync(join(dir, "shouting"), { recursive: true });
  rmSync(join(dir, "lazy"), { recursive: true });

  assert.equal(lineIn(await loadPlugins()).plugin, bundledLine, "passe draws its own line when no plugin provides one");
  assert.equal(bundledLine.line!.navigation!(), undefined, "the stock line binds no navigation key");
  assert.deepEqual(bundledLine.line!.filters!(), []);
  assert.equal(senderOf(bundledLine.line!, { document: "pick" }), undefined);
  mkdirSync(join(dir, "line"), { recursive: true });
  writeFileSync(join(dir, "line", "plugin.json"), JSON.stringify({ groups: ["working", "idle"], sender: { group: "relay" } }));
  assert.equal(lineIn(await loadPlugins()).plugin, bundledLine, "a settings-only line folder is not a plugin of its own");
  assert.deepEqual(bundledLine.line!.groups({ sessions: [] } as never).map(group => group.id), ["working", "idle"], "the stock line takes its settings from that folder");
  assert.equal(senderOf(bundledLine.line!, { document: "pick" })?.inlineGroup, "relay");
  assert.deepEqual(stockLine.line!.groups({ sessions: [], waitGroups: [{ id: "scheduled", title: "scheduled" }, { id: "waiting", title: "waiting" }] } as never).length, 10, "the fallback keeps the shipped settings");
  writeFileSync(join(dir, "line", "plugin.json"), "{");
  utimesSync(join(dir, "line", "plugin.json"), new Date(), new Date(Date.now() + 5000));
  assert.throws(() => bundledLine.line!.groups({ sessions: [] } as never), /is not JSON/);
  rmSync(join(dir, "line"), { recursive: true });
  plugin("my-line", `export const line = {
  groups: () => [{ id: "all", title: "all", empty: "nothing", rows: [{ kind: "session", id: "s1" }] }],
  sender: (on) => { if (!on.document) throw new Error("missing"); return { label: on.document, inlineGroup: "all", extra: () => {} }; },
};`);
  const mine = lineIn(await loadPlugins());
  assert.equal(mine.plugin.name, "my-line");
  assert.deepEqual(lineGroupsOf(mine.line.groups({ sessions: [], gone: [], parked: [], scheduled: [] })), [{ id: "all", title: "all", empty: "nothing", rows: [{ kind: "session", id: "s1" }] }]);
  assert.deepEqual(senderOf(mine.line, { document: "pick" }), { label: "pick", inlineGroup: "all" });
  assert.equal(senderOf(mine.line, { document: " " }), undefined);
  assert.equal(senderOf(mine.line, {}), undefined);
  plugin("second-line", `export const line = { groups: () => [] };`);
  const twoLines = await loadPlugins();
  assert.match(twoLines.problems.join("\n"), /more than one plugin provides the line: my-line, second-line. Passe uses its own./);
  assert.equal(lineIn(twoLines).plugin, bundledLine);
  rmSync(join(dir, "second-line"), { recursive: true });
  plugin("bad-line", `export const line = { groups: () => [], sender: true };`);
  assert.deepEqual((await loadPlugins()).problems, ["plugin bad-line: line.sender must be a function."]);
  rmSync(join(dir, "bad-line"), { recursive: true });
  rmSync(join(dir, "my-line"), { recursive: true });
  assert.throws(() => lineGroupsOf([{ id: "a", title: "a", empty: "", rows: [{ kind: "other", id: "x" }] }]), /not a \{ kind, id \} reference/);
  assert.throws(() => lineGroupsOf([{ id: "a", title: "a", empty: "", rows: [] }, { id: "a", title: "a", empty: "", rows: [] }]), /Repeated line group: a/);
  assert.throws(() => lineGroupsOf({}), /list of groups/);
  console.log("ok passe ships the line, an installed plugin replaces it, and its groups and sender are checked");

  const row = { agent: "claude", pid: 1, sessionId: "s1", cwd: "/w", name: "w", worktree: "w", status: "idle", first: false, steps: [], tooFull: false, bucket: "idle", detail: "" } as never;
  const labels = (items: ReturnType<typeof rowMenuOf>) => items.map(item => item.kind === "separator" ? "—" : item.label);
  assert.equal(rowActionsIn(await loadPlugins()).plugin, bundledRowActions, "passe builds row menus itself when no plugin provides rowActions");
  assert.equal(labels(rowMenuOf(bundledRowActions.rowActions!.session(row, { waitingSteps: [] }))).includes("Switch to"), false, "the stock row menu offers no Switch to");
  mkdirSync(join(dir, "row-actions"), { recursive: true });
  writeFileSync(join(dir, "row-actions", "plugin.json"), JSON.stringify({ switchTo: { families: {} } }));
  assert.equal(rowActionsIn(await loadPlugins()).plugin, bundledRowActions, "a settings-only row-actions folder is not a plugin of its own");
  assert.equal(labels(rowMenuOf(bundledRowActions.rowActions!.session(row, { waitingSteps: [] }))).includes("Switch to"), true, "switchTo in that folder adds Switch to");
  rmSync(join(dir, "row-actions"), { recursive: true });
  plugin("my-actions", `export const rowActions = {
  session: (row) => [{ kind: "act", label: "Open " + row.worktree, act: "url:https://example.test/" + row.worktree }],
  parked: () => [{ kind: "note", label: "nothing" }],
};`);
  const custom = rowActionsIn(await loadPlugins());
  assert.equal(custom.plugin.name, "my-actions");
  assert.deepEqual(rowMenuOf(custom.rowActions.session(row, { waitingSteps: [] })), [{ kind: "act", label: "Open w", act: "url:https://example.test/w" }]);
  plugin("bad-actions", `export const rowActions = { session: () => [] };`);
  const twoActions = await loadPlugins();
  assert.match(twoActions.problems.join("\n"), /plugin bad-actions: rowActions needs session and parked functions./);
  rmSync(join(dir, "bad-actions"), { recursive: true });
  rmSync(join(dir, "my-actions"), { recursive: true });
  assert.throws(() => rowMenuOf([{ kind: "act", label: "x" }]), /needs an act/);
  assert.throws(() => rowMenuOf({}), /list of items/);
  assert.deepEqual(rowMenuOf([{ kind: "submenu", label: "Open", items: [{ kind: "separator", extra: 1 }] }]), [{ kind: "submenu", label: "Open", items: [{ kind: "separator" }] }]);
  console.log("ok passe ships the row menus, an installed plugin replaces them, and their items are checked");

  plugin("usage-example", `export const usage = { read() {}, watch() {} };`);
  assert.ok((await loadPlugins()).plugins.find(p => p.name === "usage-example")?.usage);
  plugin("bad-usage", `export const usage = { read() {} };`);
  assert.deepEqual((await loadPlugins()).problems, ["plugin bad-usage: usage needs read and watch functions."]);
  rmSync(join(dir, "bad-usage"), { recursive: true });

  const stampBefore = pluginsStamp();
  plugin("line-keys", `export const lineButton = { group: "working", label: "x", run: () => ({ ok: true, note: "" }) };`);
  const stampAfter = pluginsStamp();
  assert.notEqual(stampAfter, stampBefore, "pluginsStamp changes when a plugin is added");
  writeFileSync(join(dir, "line-keys", "plugin.json"), "{}");
  assert.notEqual(pluginsStamp(), stampAfter, "and when a plugin's settings change");
  rmSync(join(dir, "line-keys", "plugin.json"));

  rmSync(join(dir, "line-keys"), { recursive: true });

  assert.deepEqual(lineNavigationStateOf({ groups: [{ id: "working", title: "working", count: 1, active: true }], rows: [{ key: "session:s1", ended: false }] }), {
    groups: [{ id: "working", title: "working", count: 1, active: true }],
    rows: [{ key: "session:s1", ended: false }],
  });
  assert.equal(lineNavigationStateOf({ groups: "bad", rows: [] }), undefined);
  assert.deepEqual(lineNavigationEventOf({ key: "w", shift: false }), { key: "w", shift: false });
  assert.equal(lineNavigationEventOf({ key: 1, shift: false }), undefined);
  assert.deepEqual(lineNavigationKeysOf({ groups: { working: "w", empty: "" }, rows: { r1: "1", bad: 2 } }), { groups: { working: "w" }, rows: { r1: "1" } });
  assert.deepEqual(lineNavigationActionOf({ kind: "group", id: "working", release: true }), { kind: "group", id: "working", release: true });
  assert.deepEqual(lineNavigationActionOf({ kind: "row", key: "session:s1" }), { kind: "row", key: "session:s1" });
  assert.deepEqual(lineNavigationActionOf({ kind: "release" }), { kind: "release" });
  assert.deepEqual(lineNavigationActionOf({ kind: "group", id: "" }), { kind: "none" });
  console.log("ok the plugin stamp follows settings, and line navigation payloads are sanitized");

  const shipped = { name: "settings-editor", dir: "/app/plugins/settings-editor", settingsEditor: { open() {} } };
  const fallback = settingsEditorIn(await loadPlugins(), shipped);
  assert.equal(fallback.ok && fallback.plugin.name, "settings-editor", "passe uses its own settings editor when no plugin offers one");
  assert.deepEqual(settingsEditorIn(await loadPlugins()), { ok: false, why: `no plugin in ${pluginsDir()} provides a settings editor.` });
  plugin("nvim-settings", `export const settingsEditor = { open() {} };`);
  const installed = settingsEditorIn(await loadPlugins(), shipped);
  assert.equal(installed.ok && installed.plugin.name, "nvim-settings", "an installed settings editor replaces passe's");
  plugin("other-settings", `export const settingsEditor = { open() {} };`);
  assert.deepEqual(settingsEditorIn(await loadPlugins(), shipped), { ok: false, why: "more than one plugin provides the settings editor: nvim-settings, other-settings." });
  rmSync(join(dir, "other-settings"), { recursive: true });
  plugin("broken-settings", `export const settingsEditor = { show() {} };`);
  assert.match((await loadPlugins()).problems.join("\n"), /plugin broken-settings: settingsEditor needs an open function/);
  rmSync(join(dir, "broken-settings"), { recursive: true });
  rmSync(join(dir, "nvim-settings"), { recursive: true });
  console.log("ok passe ships a settings editor that one installed plugin replaces");
} finally {
  rmSync(home, { recursive: true, force: true });
}
