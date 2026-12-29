import "./fixture-workflow-host.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate as pause } from "node:timers/promises";
import vm from "node:vm";
import ts from "typescript";
import type { Line } from "./line.ts";
import { lineWith } from "../plugins/line/index.ts";
import { senderOf, type LineSender } from "./plugins.ts";
import type { RefreshReading } from "./refresh-reading.ts";
import { refreshQueue } from "./refresh-queue.ts";
import { scanKey } from "./line.ts";
import { guestRestarted } from "./session-record.ts";
import { workflowActivityUpdates } from "../plugins/workflows/blocked-workflows.ts";
import type { WorkflowActivity } from "./plugin-api.ts";
import { wakeUpdates } from "./wake-launch.ts";
import { roundDir } from "./paths.ts";
import { wentDown } from "./record-check.ts";
import { slowHostChanges } from "./slow-log.ts";
import { machineProblemTracker } from "./machine-problems.ts";

const source = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const main = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "main") as ts.FunctionDeclaration;
const names = new Set(["beat", "freshLine", "refresh", "redraw", "push", "sweepLater", "sweepAsync", "scanArgs", "reportSlowHosts"]);
const state = new Set(["beating", "lineReading", "passeStartedAt", "takenAtStart", "readProblem", "inventoryReads", "lineReads", "slowHostPlaces", "machineProblems"]);
const selected = main.body!.statements.filter(node =>
  ts.isFunctionDeclaration(node) ? names.has(node.name?.text ?? "") :
    ts.isVariableStatement(node) && node.declarationList.declarations.some(one => state.has(one.name.getText(source))));
assert.equal(selected.length, names.size + state.size);
const js = ts.transpileModule(selected.map(node => node.getText(source)).join("\n") + `
({beat,refresh,redraw,push,freshLine,sweepLater})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function fixture() {
  let epoch = 0;
  let now = 100;
  let settled = 0;
  let onSettle: (() => boolean) | undefined;
  let onPush: (() => void) | undefined;
  let workflowCurrent: (() => boolean) | undefined;
  let workflowDone: ((results?: unknown[]) => void) | undefined;
  const reads: { resolve(value: RefreshReading): void; reject(error: Error): void; signal: AbortSignal; epoch: number; started: number }[] = [];
  const payloads: (Line & { sender?: LineSender })[] = [];
  const events: string[] = [];
  const displayedWorkflows: RefreshReading["inventory"]["workflows"][] = [];
  const settledExpos: RefreshReading["inventory"]["expos"][] = [];
  const advancedWorkflows: RefreshReading["inventory"]["workflows"][] = [];
  const reportedWorkflows: Parameters<typeof workflowActivityUpdates>[0][] = [];
  let gone: Line["gone"] = [];
  const posted: string[] = [];
  const context = vm.createContext({
    trackerPluginsStamp: undefined,
    line: null, quitting: false, checkingWorkflows: false, showing: null, lifecycle: { transitions: {} },
    readOldMs: 6000, moving: new Map(), handoffs: new Map(), dark: false, wentDown, guestRestarted,
    waking: false, wakePending: false, tray: { setTitle: () => events.push("tray") },
    Date: { now: () => now }, queueMicrotask,
    process: { stderr: { write: () => {} } },
    lineButtons: [], lineFilters: [], activeLine: lineWith(() => ({ sender: { group: "relay" } })), senderOf, lineGroups: () => [], reportPrLinks() {}, refreshTrackerPlugins() {}, refreshQueue, timed: (_job: string, fn: unknown) => fn, phase: () => {},
    __dirname: "/fixture", join: (...parts: string[]) => parts.join("/"),
    roundReader: () => ({ read: () => { throw new Error("use the paired fixture reader"); } }),
    scanKey, slowHostChanges, machineProblemTracker, recordSlow: async () => {},
    readRefreshSnapshot: (signal: AbortSignal) => new Promise<RefreshReading>((resolve, reject) => reads.push({ resolve, reject, signal, epoch, started: now })),
    stale: () => { epoch++; },
    withRunner: (_runner: unknown, seen: Line, runs?: RefreshReading["inventory"]["workflows"]) => { if (runs) displayedWorkflows.push(runs); return seen; },
    runner: {}, flows: {}, firstReported: new Map(), unroutedReported: new Set(), tilde: (path: string) => path,
    wakesReported: new Set(), wakeUpdates,
    guarded: (_runner: unknown, hook: string, fallback: unknown, call: (workflows: unknown) => unknown) => hook !== "activity" ? fallback : call({
      activity: (input: WorkflowActivity<import("../plugins/workflows/workflow-run.ts").Run>) => {
        reportedWorkflows.push(input.runs);
        return workflowActivityUpdates(input.runs, input.launches, new Map(), input.first, (path: string) => path, input.replacements, input.resumable, input.heldAddresses);
      },
    }),
    firstLaunchUpdates: () => [],
    post: (update: { id: string }) => posted.push(update.id),
    errorsWorked: { refresh() {} }, taskIdFor: () => undefined,
    promptsReported: new Map(), promptUpUpdates: () => [], trackerView: null,
    settle: (_seen: Line, _current: unknown, inventory: RefreshReading["inventory"]) => { settled++; settledExpos.push(inventory.expos); return onSettle?.() ?? false; },
    lineView: { webContents: { send: (_channel: string, payload: Line) => { payloads.push(payload); onPush?.(); } } },
    openWake: () => events.push("wake"), showError: () => {}, syncAskCard: () => {}, nudgeIdle: () => {},
    menuBarTitle: () => "", refreshTickets: () => events.push("ticket"), repr: () => events.push("pr"), prCwds: () => [],
    tickWorkflows: (_sessions: unknown, _runtime: unknown, current: () => boolean, runs: RefreshReading["inventory"]["workflows"]) => {
      events.push("workflow"); workflowCurrent = current; advancedWorkflows.push(runs);
      return new Promise(resolve => { workflowDone = (results = []) => resolve(results); });
    },
    bringBackAll: (ids: Set<string>) => events.push(`restore:${[...ids].join(",")}`),
    scanAsync: async () => { events.push("manual"); return empty(); },
  });
  const api = vm.runInContext(js, context);
  function empty(): Line { return { sessions: [], gone: [], parked: [], scheduled: [], scannedAt: now }; }
  function complete(id?: string, tmuxUp = true, inventory: RefreshReading["inventory"] = { workflows: [], expos: [], routedExpos: [] }, scannedFor?: string) {
    const read = reads.shift()!;
    assert.ok(read);
    read.resolve({
      inventory,
      startedAt: read.started,
      current: () => read.epoch === epoch && !read.signal.aborted && now - read.started <= 6000,
      tmuxUp,
      scan: () => ({ ...empty(), gone, sessions: id ? [{ sessionId: id }] as Line["sessions"] : [] }),
      ...(scannedFor !== undefined ? { scanned: { key: scannedFor, line: { ...empty(), sessions: [{ sessionId: `${id}-off-thread` }] as Line["sessions"] } } } : {}),
    });
    return read;
  }
  return { api, reads, events, payloads, complete, context, displayedWorkflows, reportedWorkflows, posted, settledExpos, advancedWorkflows,
    settled: () => settled, setSettle: (fn?: () => boolean) => { onSettle = fn; },
    setPush: (fn?: () => void) => { onPush = fn; },
    workflowCurrent: () => workflowCurrent?.(), finishWorkflow: (results?: unknown[]) => workflowDone?.(results),
    advance: (ms: number) => { now += ms; },
    guestLost: (sessionId: string, lostAt: number, why?: string) => {
      gone = [{ sessionId, agent: "pi", cwd: "/w", worktree: "w", name: "?", status: "gone", seenAt: now, record: `r-${sessionId}`, went: guestRestarted, lostAt, why }];
    },
    wentDownWithMachine: (...ids: string[]) => {
      gone = ids.map((sessionId) => ({ sessionId, agent: "claude", cwd: "/w", worktree: "w", name: "?", status: "gone", seenAt: now, record: `r-${sessionId}`, went: wentDown, lostAt: now }));
    },
  };
}

const guest = fixture();
guest.guestLost("prior-boot", 1);
guest.api.refresh();
await pause();
guest.complete();
await pause();
assert.ok(guest.events.includes("restore:prior-boot"), "guest recovery survives the window reopening after loss was recorded");
guest.guestLost("uncertain", 1, "A launch was not confirmed.");
guest.api.refresh();
await pause();
guest.complete();
await pause();
assert.ok(!guest.events.includes("restore:uncertain"), "an uncertain launch is not automatically repeated");

const interrupted = fixture();
const task = "20261214-140810-unconfirmed";
const firstLaunches = [{ task, pane: "session-host/local/failed", round: roundDir(task), cwd: "/w", record: "first", detail: "outcome-unknown" }];
const failedWakes = [{ record: "wake", pane: "session-host/local/run", key: "park", worktree: "sample", detail: "outcome-unknown" }];
const snapshot = {
  current: () => true, inventory: { workflows: [], expos: [], routedExpos: [] },
  scan: () => ({ sessions: [], parked: [], scheduled: [], gone: [], firstLaunches, failedWakes, scannedAt: 100 }),
};
interrupted.context.unroutedReported.add(roundDir(task));
interrupted.api.redraw(snapshot, false);
interrupted.api.redraw(snapshot, false);
assert.deepEqual(interrupted.posted, [`failed:${roundDir(task)}`, "successor:session-host/local/failed", "retry-wake:wake"], "refresh withdraws the generic notice and offers one retry per attempt");
assert.deepEqual(interrupted.events, ["tray", "tray"], "redraw does not start a replacement");

const relaying = fixture();
relaying.context.line = { sessions: [], scannedAt: 100, onScreen: { sessionId: "s", document: "pick" } };
relaying.api.push();
assert.deepEqual(relaying.payloads.at(-1)?.sender, { label: "showing pick", inlineGroup: "relay" });
relaying.context.activeLine = lineWith(() => ({}));
relaying.api.push();
assert.equal(relaying.payloads.at(-1)?.sender, undefined, "turning the sender setting off clears the sender on the same scan");

const f = fixture();
f.api.push();
assert.equal(f.payloads.at(-1)?.loading, true);
f.wentDownWithMachine("remembered");
f.api.refresh();
f.api.refresh();
await pause();
assert.equal(f.reads.length, 1);
assert.equal(f.events.length, 0, "loading data cannot restore sessions or run automatic actions");
const initialInventory: RefreshReading["inventory"] = { workflows: [{
  version: 1, id: "blocked", name: "blocked", round: "/blocked", log: "", index: 0, phases: [], completed: [], status: "blocked",
} as import("../plugins/workflows/workflow-run.ts").Run], expos: [{ dir: "first-round", hostPhase: null, pid: 1, sessionId: "one", started: 0, cwd: "/nowhere", agent: "claude" }], routedExpos: [] };
const first = f.complete("one", true, initialInventory);
await pause();
assert.equal(first.signal.aborted, false, "successful publication keeps its freshness token usable");
assert.equal(f.displayedWorkflows.at(-1), initialInventory.workflows);
assert.equal(f.reportedWorkflows.at(-1), initialInventory.workflows, "blocked workflows are reported from the same inventory");
assert.deepEqual(f.posted, ["workflow:/blocked"], "a blocked workflow is posted to Activity");
assert.equal(f.settledExpos.at(-1), initialInventory.expos);
assert.equal(f.api.freshLine()?.sessions[0]?.sessionId, "one");
assert.deepEqual(f.events, ["tray", "restore:remembered"]);
assert.equal(f.payloads.at(-1)?.loading, undefined);

f.events.length = 0;
const failedBeat = f.api.beat();
await pause();
f.reads.shift()!.reject(new Error("unavailable"));
await failedBeat;
assert.equal(f.payloads.at(-1)?.sessions[0]?.sessionId, "one");
assert.match(f.payloads.at(-1)?.readProblem ?? "", /failed/);
assert.ok(f.payloads.at(-1)?.readAge);
assert.equal(f.api.freshLine(), undefined);
assert.deepEqual(f.events.slice(), [], "failure does not settle, remember an empty line, or authorize workflows");
const manual = f.api.sweepLater();
await pause();
f.reads.shift()!.reject(new Error("still unavailable"));
await manual;
assert.deepEqual(f.events, ["manual"], "a manual action whose read fails scans for itself, not the display cache");
f.events.length = 0;

const recovering = f.api.beat();
await pause();
const recoveredInventory: RefreshReading["inventory"] = { workflows: [], expos: [], routedExpos: [] };
f.complete(undefined, true, recoveredInventory);
await pause();
assert.equal(f.advancedWorkflows.at(-1), recoveredInventory.workflows, "workflow advancement uses the published inventory, not a new enumeration");
assert.ok(!f.events.includes("pr"), "branch lookup waits for plugin discovery");
f.context.trackerPluginsStamp = "loaded";
assert.equal(f.payloads.at(-1)?.sessions.length, 0, "successful empty scans clear vanished sessions");
assert.equal(f.payloads.at(-1)?.readProblem, undefined);
assert.equal(f.payloads.at(-1)?.readAge, undefined);
assert.equal(f.workflowCurrent(), true);
f.api.refresh();
assert.equal(f.workflowCurrent(), false, "invalidation after a workflow starts revokes that batch's snapshot");
f.finishWorkflow();
await recovering;
await pause();
f.complete("new");
await pause();

f.events.length = 0;
f.api.refresh();
await pause();
f.api.refresh();
f.complete("obsolete", false, { workflows: [], expos: [{ dir: "obsolete-round", hostPhase: null, pid: 1, sessionId: "obsolete", started: 0, cwd: "/nowhere", agent: "claude" }], routedExpos: [] });
await pause();
assert.equal(f.payloads.at(-1)?.sessions[0]?.sessionId, "new");
assert.deepEqual(f.events.slice(), [], "obsolete reads neither settle nor save a false tmux shutdown");
assert.ok(!f.settledExpos.some(expos => expos.some(candidate => candidate.dir === "obsolete-round")));
f.complete("latest");
await pause();
assert.equal(f.payloads.at(-1)?.sessions[0]?.sessionId, "latest");

const beforeSettle = f.settled();
f.setSettle(() => true);
f.api.refresh();
await pause();
f.complete("before-action");
await pause();
assert.equal(f.payloads.at(-1)?.sessions[0]?.sessionId, "latest");
f.complete("after-action");
await pause();
assert.equal(f.settled(), beforeSettle + 1, "follow-up scans publish the result without retrying failed actions in a tight loop");
assert.equal(f.payloads.at(-1)?.sessions[0]?.sessionId, "after-action");
f.setSettle();

f.events.length = 0;
f.setPush(() => { f.setPush(); f.api.refresh(); });
const raced = f.api.beat();
await pause();
f.complete("raced");
await pause();
assert.ok(!f.events.includes("workflow"), "a change during publication needs a follow-up before workflow checks");
f.complete("raced-fresh");
await pause();
assert.equal(f.workflowCurrent(), true);
const duringWorkflow = f.api.beat();
await pause();
assert.equal(f.reads.length, 1, "slow workflow handoffs do not stop scheduled line reads");
f.complete("workflow-still-running");
await duringWorkflow;
assert.ok(f.events.includes("pr"), "the PR refresh runs once plugin discovery has completed");
assert.equal(f.events.filter(event => event === "workflow").length, 1, "one workflow batch remains in flight while line scans continue");
assert.equal(f.workflowCurrent(), false, "a newer completed line read replaces the old workflow snapshot");
f.finishWorkflow();
await raced;

f.events.length = 0;
const stalled = f.api.beat();
await pause();
f.advance(6001);
await f.api.beat();
assert.equal(f.payloads.at(-1)?.sessions[0]?.sessionId, "workflow-still-running");
assert.equal(f.payloads.at(-1)?.readAge, 6001);
assert.equal(f.api.freshLine(), undefined);
assert.equal(f.reads.length, 1, "timer ticks join a stalled scan rather than launching more reads");
f.complete("too-old");
await pause();
assert.ok(!f.events.includes("workflow"));
f.complete("recovered");
await pause();
f.finishWorkflow();
await stalled;
assert.equal(f.payloads.at(-1)?.readAge, undefined);

f.events.length = 0;
const closing = f.api.beat();
await pause();
f.context.quitting = true;
f.complete("late");
await closing;
assert.equal(f.payloads.at(-1)?.sessions[0]?.sessionId, "recovered");
assert.deepEqual(f.events, []);
const g = fixture();
g.wentDownWithMachine("retry-once");
g.api.refresh();
await pause();
g.reads.shift()!.reject(new Error("startup failed"));
await pause();
assert.equal(g.payloads.at(-1)?.loading, true);
assert.ok(g.payloads.at(-1)?.readProblem);
assert.equal(g.events.length, 0);
g.api.refresh();
await pause();
g.complete();
await pause();
assert.deepEqual(g.events, ["tray", "restore:retry-once"], "failed startup defers restoration until a successful retry");
g.events.length = 0;
g.api.refresh();
await pause();
g.complete();
await pause();
assert.deepEqual(g.events, ["tray"], "a session that went down with the machine is brought back once");

const h = fixture();
h.api.refresh();
await pause();
h.context.showing = "now";
h.complete("early", true, undefined, scanKey(["before"]));
await pause();
assert.equal(h.payloads.length, 0, "a line scanned for another document on screen is not published");
assert.equal(h.reads.length, 1, "it is read again for the document on screen now");
h.complete("current", true, undefined, scanKey(["now"]));
await pause();
assert.equal(h.payloads.at(-1)?.sessions[0]?.sessionId, "current-off-thread", "the line scanned off the main thread is the one published");
const clicked = h.api.sweepLater();
await pause();
assert.equal(h.reads.length, 1, "a manual action asks for a new read rather than taking the line on screen");
h.complete("after-click", true, undefined, scanKey(["now"]));
assert.equal((await clicked).sessions[0]?.sessionId, "after-click-off-thread", "it gets the line read after the click");
assert.ok(!h.events.includes("manual"), "it does not scan on the window's thread");

console.log("ok   real refresh functions coalesce scans, retain stale display, recover, follow settle changes and gate automatic work");
