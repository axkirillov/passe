import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { endedWithProblem, notDone, underway } from "./actions.ts";

const text = readFileSync(new URL("./main.ts", import.meta.url), "utf8");
const source = ts.createSourceFile("main.ts", text, ts.ScriptTarget.Latest, true);
const listeners: string[] = [];
function visit(node: ts.Node) {
  if (ts.isCallExpression(node) && node.expression.getText(source) === "ipcMain.on"
    && ["\"activity:say\"", "\"worktrees:activity\"", "\"activity:take\"", "\"activity:dismiss\""].includes(node.arguments[0]?.getText(source) ?? "")) listeners.push(node.getText(source));
  if (ts.isFunctionDeclaration(node) && ["sayActivity", "post", "runActivityHook", "resolveFirst", "announced", "eachActivityPlugin", "showLeftover", "finishDone"].includes(node.name?.text ?? "")) listeners.push(node.getText(source));
  ts.forEachChild(node, visit);
}
visit(source);
assert.equal(listeners.length, 12);
const handlers = new Map<string, (...args: any[]) => void>();
const line = {};
const trees = {};
const tracker = { send: (channel: string, update: unknown) => sent.push([channel, update]) };
const sent: any[][] = [];
const hookEvents: string[] = [];
const updates: [string, string][] = [];
const guestUpdates: string[] = [];
const hostRetries: string[] = [];
const resolutions: string[] = [];
let restarts = 0;
const retries: string[] = [];
const attempt = { task: "task", pane: "/round", record: "current", cwd: "/tree", detail: "failure" };
const firstReported = new Map<string, typeof attempt & { grouped?: boolean; exited?: boolean; replacement?: string }>([["/round", { ...attempt, grouped: true }]]);
const workflowBlocks = new Map<string, { target: string }>();
let response = 0;
const activityHooks: { name: string; activity: Record<string, (...args: any[]) => any> }[] = [];
const pluginActivityApi = {
  taskHome: "/task",
  post: (update: unknown) => sent.push(["line:activity", update]),
};
const stderrLines: string[] = [];
const vmApi = runInNewContext(ts.transpileModule(listeners.join(";\n") + ";\n({ post, announced, showLeftover, finishDone })", {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText, {
  ipcMain: { on: (name: string, handler: (...args: any[]) => void) => handlers.set(name, handler) },
  lineView: { webContents: line }, treesView: { webContents: trees },
  trackerView: { webContents: tracker },
  stableError: (kind: string, text: string) => `${kind}:${text}`,
  randomUUID: () => "notice-one",
  activities: { hooks: () => activityHooks },
  pluginActivityApi,
  endedWithProblem, notDone, underway, finishedDone: new Set<string>(), recordDone: async () => {},
  errorsWorked: { show: (update: unknown) => sent.push(["line:activity", update]), dismissed: (id: string) => hookEvents.push(`closed:${id}`) },
  reloadActivityPlugins: () => assert.fail("a press uses the plugins already loaded"),
  updateOffers: new Map([["update:local", "local"]]),
  updateCards: { restart: false },
  buildOffered: undefined,
  runner: {
    workflows: {
      act: (id: string, secondary: boolean, record: unknown) => {
        const block = workflowBlocks.get(id);
        if (!block) return false;
        if (!secondary && record === block.target) resolutions.push(`workflow ${id}`);
        return true;
      },
      dismiss: (id: string) => workflowBlocks.has(id),
    },
  },
  flows: {},
  guarded: (runner: any, _hook: string, fallback: unknown, call: (workflows: any) => unknown) => runner ? call(runner.workflows) : fallback,
  runHarnessUpdate: (agent: string, id: string) => updates.push([agent, id]),
  guestHostPrefix: "guest-host:",
  updateGuestHost: (machine: string) => guestUpdates.push(machine),
  installBuild: () => {},
  pluginsChangedCardId: "plugins-changed",
  startRestart: () => { restarts++; },
  line: { firstLaunches: [attempt] },
  firstReported,
  dialog: { showMessageBox: async () => ({ response }) },
  shell: { trashItem: (path: string) => resolutions.push(`trash ${path}`) },
  recovering: new Set(),
  lifecycle: {
    retireFirst: (first: typeof attempt, replacement: string) => {
      resolutions.push(`retire ${first.task} ${replacement}`);
      return { ok: true, note: "retired", trash: "/saved" };
    },
    retryFirst: (task: string, record: string) => {
      resolutions.push(`retry ${task} ${record}`);
      return { ok: false, why: "host offline" };
    },
    endFirst: (task: string, record: string) => {
      resolutions.push(`end ${task} ${record}`);
      return { ok: true, note: "ended" };
    },
  },
  firstLaunchActivity: (_first: unknown, detail: string) => ({ state: "attention", detail }),
  tilde: (path: string) => path,
  refresh: () => {},
  retryWake: (record: string) => retries.push(record),
  updateHostAndRetry: (record: string) => hostRetries.push(record),
  process: { stderr: { write: (text: string) => stderrLines.push(text) } },
});
const say = handlers.get("activity:say")!;
say({ sender: line }, "Session parked", false);
assert.equal(sent[0][0], "line:activity");
assert.equal(sent[0][1].state, "success");
assert.equal(sent[0][1].detail, "Session parked");
say({ sender: line }, "Could not park", true);
assert.equal(sent[1][1].state, "attention");
assert.equal(sent[1][1].error, "notice:Could not park", "a notice carries its stable error id");
for (const args of [[{}, "bad", false], [line, "", false], [line, {}, false], [line, "bad", "true"]]) say({ sender: args[0] }, args[1], args[2]);
assert.equal(sent.length, 2);
say({ sender: line }, "tree is archived", false, true);
assert.equal(sent.pop()![1].quiet, true, "a quiet notice keeps its mark on the way to the panel");
say({ sender: line }, "tree is archived", false, "yes");
assert.equal(sent.pop()![1].quiet, undefined);
activityHooks.push({ name: "filter", activity: { onPost: (item: any) => item.title === "Done" ? null : undefined } });
vmApi.announced({ ok: true, note: "tree is waking" });
assert.equal(sent.length, 2, "a plugin can hide a notice that passe announces itself");
activityHooks.pop();
vmApi.announced({ ok: true, note: "tree is waking" });
assert.deepEqual([sent[2][0], sent[2][1].title, sent.pop()![1].detail], ["line:activity", "Done", "tree is waking"]);
const kept = { ok: true, note: "tree is archived; its worktree is gone, but its branch is in use", left: true };
const shown = () => { const { state, title, target, detail } = sent.pop()![1]; return { state, title, target, detail }; };
const problem = { state: "attention", title: endedWithProblem, target: "tree", detail: kept.note };
assert.equal(vmApi.showLeftover("tree", kept).quiet, true, "the row menu adds no second card");
assert.deepEqual(shown(), problem, "something left behind stays until dismissed");
const clean = { ok: true, note: "tree is archived", quiet: true };
assert.equal(vmApi.showLeftover("tree", clean), clean);
assert.equal(sent.length, 2, "a clean ending posts nothing");
vmApi.finishDone({ worktree: "tree" }, true, kept);
assert.deepEqual(shown(), problem, "an archive from the row menu reports what it left");
vmApi.finishDone({ worktree: "tree" }, true, clean);
assert.equal(sent.length, 2);
const ending = { worktree: "tree", endsTask: { activity: "end-one", session: { cwd: "/tree", worktree: "tree" } } };
vmApi.finishDone(ending, true, kept);
assert.equal(sent.at(-1)![1].id, "end-one");
assert.deepEqual(shown(), problem, "the Done card's own item becomes the problem");
vmApi.finishDone(ending, true, clean);
assert.equal(shown().state, "success");
const report = handlers.get("worktrees:activity")!;
const update = { id: "cleanup", title: "Cleanup", state: "running" };
report({ sender: trees }, update);
assert.deepEqual({ ...sent[2][1] }, { ...update, error: "worktrees:Cleanup " });
report({ sender: line }, update);
report({ sender: trees }, { ...update, state: "invalid" });
report({ sender: trees }, { ...update, detail: {} });
assert.equal(sent.length, 3);

activityHooks.push({
  name: "broken",
  activity: {
    onPost: () => { throw new Error("plugin boom"); },
    onAction: () => { throw new Error("action boom"); },
  },
});
activityHooks.push({
  name: "ledger",
  activity: {
    onPost: (item: any, api: any) => {
      if (item.error === "suppressed") {
        api.post({ id: item.id, state: "attention", title: "", gone: true });
        api.post({ id: "error-ledger:t1", state: "tracked", title: item.title, action: "dismiss" });
        return null;
      }
      return undefined;
    },
    onAction: (id: string) => hookEvents.push(`action:${id}`),
    onDismiss: (id: string) => hookEvents.push(`dismiss:${id}`),
  },
});
sent.length = 0;
vmApi.post({ id: "a1", state: "attention", title: "It was not woken", error: "suppressed" });
assert.deepEqual(sent.map(([, item]) => ({ id: item.id, state: item.state, gone: item.gone, action: item.action })), [
  { id: "a1", state: "attention", gone: true, action: undefined },
  { id: "error-ledger:t1", state: "tracked", gone: undefined, action: "dismiss" },
]);
assert.ok(stderrLines.some((line) => line.includes("plugin broken activity.onPost failed:") && line.includes("plugin boom")));
const take = handlers.get("activity:take")!;
take({ sender: line }, "retry-wake:wrong");
take({ sender: tracker }, "retry-wake:attempt");
assert.deepEqual(retries, ["attempt"]);
take({ sender: line }, "retry-wake:wrong", true);
take({ sender: tracker }, "retry-wake:attempt", true);
assert.deepEqual([retries, hostRetries], [["attempt"], ["attempt"]], "the second button on a refused wake updates its host first");
const dismiss = handlers.get("activity:dismiss")!;
take({ sender: line }, "update:local");
take({ sender: tracker }, "update:local");
assert.deepEqual(updates, [["local", "update:local"]]);
take({ sender: line }, "guest-host:passe-linux");
take({ sender: tracker }, "guest-host:passe-linux");
assert.deepEqual(guestUpdates, ["passe-linux"], "only the tracker's Update updates a guest host");
take({ sender: line }, "plugins-changed");
assert.equal(restarts, 0, "only the tracker can restart passe");
take({ sender: tracker }, "plugins-changed");
assert.equal(restarts, 1, "taking the plugins-changed offer restarts passe");
take({ sender: tracker }, "error-ledger:t1");
dismiss({ sender: tracker }, "custom:1");
take({ sender: line }, "ignored");
await new Promise<void>((done) => setImmediate(done));
assert.deepEqual(hookEvents, ["action:error-ledger:t1", "closed:custom:1", "dismiss:custom:1"]);
assert.ok(stderrLines.some((line) => line.includes("plugin broken activity hook failed:") && line.includes("action boom")));
take({ sender: line }, "successor:/round", true, "current");
take({ sender: tracker }, "successor:/round", true, "stale");
take({ sender: tracker }, "successor:/round", true);
assert.deepEqual(resolutions, []);
take({ sender: tracker }, "successor:/round", false, "current");
await new Promise<void>(done => setImmediate(done));
assert.equal(sent.at(-1)![1].detail, "host offline\nfailure");
take({ sender: tracker }, "successor:/round", true, "current");
await new Promise<void>(done => setImmediate(done));
assert.equal(sent.at(-1)![1].title, "Task ended without retry");
take({ sender: tracker }, "successor:/round", false, "current");
assert.deepEqual(resolutions, ["retry task current", "end task current"]);
resolutions.length = 0;
const retired = { ...attempt, grouped: true, exited: true, replacement: "next" };
firstReported.set("/round", retired);
const act = (secondary = false) => take({ sender: tracker }, "successor:/round", secondary, "current");
act(true);
act();
await new Promise<void>(done => setImmediate(done));
assert.deepEqual(resolutions, [], "Cancel and stale secondary actions leave the launch alone");
response = 1;
act();
firstReported.set("/round", { ...retired, replacement: "newer" });
await new Promise<void>(done => setImmediate(done));
assert.deepEqual(resolutions, [], "changing the replacement invalidates confirmation");
act();
act();
await new Promise<void>(done => setImmediate(done));
assert.deepEqual(resolutions, ["retire task newer", "trash /saved"]);
assert.equal(sent.at(-1)![1].title, "Launch retired");
workflowBlocks.set("successor:/round", { target: "/round" });
act();
take({ sender: tracker }, "successor:/round", false);
take({ sender: tracker }, "successor:/round", false, "/round");
assert.deepEqual(resolutions.slice(2), ["workflow successor:/round"], "only the current workflow address can be retried");
assert.doesNotMatch(text, /popAttention|popError|"errors:show"/);
assert.doesNotMatch(text, /lineView\?\.webContents\.send\("line:(?:say|activity)"/);
console.log("ok activity, plugin hooks, and notices route to the left tracker with sender and payload checks");
