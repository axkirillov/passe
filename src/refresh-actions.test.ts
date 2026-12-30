import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function extract(file: string, name: string): string {
  const source = ts.createSourceFile(file, readFileSync(new URL(file, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  let found = "";
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node.getText(source).replace(/^export /, "");
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(found);
  return ts.transpileModule(found + `\n${name}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}

const calls: string[] = [];
let current = true;
const workflow = vm.runInNewContext(extract("../plugins/workflows/transitions.ts", "tickRuns"), {
  runtime: {},
  workflows: {
    runs: () => ["one", "two"].map(round => ({ round, status: "running", phases: [1, 2] })),
    lockAsync: async () => async () => {},
    readAsync: async (round: string) => ({ round, status: "running", owner: round, index: 0, phases: [1, 2] }),
    matches: (session: string, owner: string) => session === owner,
    repin: (run: { round: string }) => calls.push(`repin:${run.round}`),
    completed: () => true,
  },
  host: { heldForAnswer: () => false, betweenTurns: () => true },
});
const launches = {
  async handoff(source: string) {
    calls.push(`handoff:${source}`);
    await Promise.resolve();
    current = false;
    return { ok: true };
  },
};
await workflow(["one", "two"], launches, () => current);
assert.deepEqual(calls, ["repin:one", "handoff:one"], "a second workflow cannot use a snapshot invalidated across a handoff await");
calls.length = 0;
await workflow(["one", "two"], launches, () => false);
assert.equal(calls.length, 0, "a snapshot invalidated between queue resolution and the workflow call does no work");

{
  const locked: string[] = [];
  const parked = (round: string, pending = false) => ({ round, owner: { cwd: round }, status: "parked", phases: [1], pending });
  const tick = vm.runInNewContext(extract("../plugins/workflows/transitions.ts", "tickRuns"), {
    runtime: {}, workflows: {
      woken: (run: { owner: { cwd: string } }, session: { cwd: string }) => run.owner.cwd === session.cwd,
      lockedSince: async (run: { round: string }) => run.round === "already-locked" ? 100 : undefined,
      lockAsync: async (run: { round: string }) => { locked.push(run.round); return async () => {}; },
      readAsync: async () => undefined,
    },
  });
  const dormant = Array.from({ length: 100 }, (_, i) => parked(`away-${i}`));
  await tick([{ cwd: "awake" }], undefined, () => true, [...dormant, parked("awake"), parked("pending", true), parked("already-locked")]);
  assert.deepEqual(locked, ["awake", "pending", "already-locked"], "dormant workflows cause no lock writes; resumption, transitions and lock recovery still recheck under lock");
}

for (const invalidatedAt of ["lock", "read"] as const) {
  let valid = true;
  let releases = 0;
  const candidate = { round: "one", status: "running", phases: [1, 2] };
  const tick = vm.runInNewContext(extract("../plugins/workflows/transitions.ts", "tickRuns"), {
    runtime: {}, workflows: {
      runs: () => { throw new Error("supplied inventory must not rescan"); },
      lockAsync: async () => { if (invalidatedAt === "lock") valid = false; return async () => { releases++; }; },
      readAsync: async () => { if (invalidatedAt === "read") valid = false; return candidate; },
    },
  });
  assert.equal((await tick([], undefined, () => valid, [candidate])).length, 0);
  assert.equal(releases, 1, "invalidation under a workflow lock releases it without acting");
}

for (const delayedAt of ["lock", "read", "release"] as const) {
  let valid = true;
  let reached!: () => void;
  let resume!: () => void;
  const waiting = new Promise<void>(resolve => { reached = resolve; });
  const gate = new Promise<void>(resolve => { resume = resolve; });
  const actions: string[] = [];
  const delay = async (stage: string) => { if (stage === delayedAt) { reached(); await gate; } };
  const run = { round: "one", status: "running", phases: [1, 2], index: 0 };
  const tick = vm.runInNewContext(extract("../plugins/workflows/transitions.ts", "tickRuns"), {
    runtime: {}, workflows: {
      lockAsync: async () => { await delay("lock"); return async () => { actions.push("release"); await delay("release"); }; },
      readAsync: async () => { await delay("read"); return run; },
      matches: () => true, repin: () => actions.push("repin"), completed: () => true,
    },
    host: { heldForAnswer: () => false, betweenTurns: () => true },
  });
  const batch = tick([{}], { handoff: async () => { actions.push("handoff"); return { ok: true }; } }, () => valid, [run]);
  await waiting;
  valid = false;
  resume();
  assert.equal((await batch).length, 0);
  assert.deepEqual(actions, delayedAt === "release" ? ["repin", "release"] : ["release"], "a line invalidated during any lock/read/release await cannot start a transition");
}

for (const invalidatedAt of ["before", "validation", "marked"] as const) {
  let valid = invalidatedAt !== "before";
  const marked: string[] = [];
  const fail = vm.runInNewContext(extract("./main.ts", "failUnroutedRounds"), {
    verdict: () => { if (invalidatedAt === "validation") valid = false; return "exited"; },
    stopExpo: () => {}, allRecords: () => [], launchStillRunning: () => undefined, heldRounds: new Set(),
    markUnrouted: (dir: string) => { marked.push(dir); valid = false; },
    endExpoLater: () => {},
    tilde: (dir: string) => dir, postFailure: () => {}, process: { stderr: { write() {} } },
  });
  fail([{ dir: "one" }, { dir: "two" }], () => valid);
  assert.deepEqual(marked, invalidatedAt === "marked" ? ["one"] : [], "expo failure writes stop before or after freshness is revoked");
}

{
  const ended: string[] = [];
  const reported: string[] = [];
  const held: string[] = [];
  const marked: string[] = [];
  const fail = vm.runInNewContext(extract("./main.ts", "failUnroutedRounds"), {
    verdict: (candidate: { dir: string }) => candidate.dir === "running" ? "running" : "exited",
    stopExpo: () => {}, markUnrouted: (dir: string) => marked.push(dir), allRecords: () => [], heldRounds: new Set(),
    launchStillRunning: (dir: string, _records: unknown, facts: Record<string, unknown>) => facts[dir] ? { detail: "started" } : undefined,
    holdRunningLaunch: (candidate: { dir: string }) => held.push(candidate.dir),
    endExpoLater: (ending: { cwd: string }) => ended.push(ending.cwd),
    tilde: (dir: string) => dir, postFailure: (dir: string) => reported.push(dir), process: { stderr: { write() {} } },
  });
  fail([{ dir: "running", cwd: "running" }, { dir: "exited", cwd: "exited" }], () => true);
  assert.deepEqual(ended, ["exited"], "an expo that ended unrouted is torn down; a running one is left alone");
  fail([{ dir: "blocked", cwd: "blocked" }], () => true, [{ round: "blocked", status: "blocked", pending: { target: "host/run" } }]);
  assert.deepEqual(reported, ["exited"], "the blocked successor already has its own notice");
  marked.length = 0;
  const working = [{ dir: "working", cwd: "working" }];
  fail(working, () => true, [], { working: { phase: "started" } });
  assert.deepEqual(held, ["working"]);
  assert.deepEqual(marked, [], "a working agent whose readiness was not saved is not reported as unrouted");
  assert.deepEqual(reported, ["exited"]);
  fail(working, () => true, [], {});
  assert.deepEqual(marked, ["working"], "once its process is gone the round is reported");
}

current = true;
let recoveries = 0;
const archive = vm.runInNewContext(extract("./archive.ts", "settleArchiving"), {
  resumeArchives: () => { recoveries++; },
  closeNoted: () => {}, running: () => true, settling: new Set(), currentStop: () => true,
  waiting: () => [{ key: "one" }, { key: "two" }],
  settleOne: async (one: { key: string }) => { calls.push(one.key); await Promise.resolve(); current = false; return { ok: true }; },
});
assert.equal((await archive({ sessions: [], current: () => current })).length, 1);
assert.deepEqual(calls, ["one"], "a second archive cannot start from an invalidated snapshot after the first archive yields");
calls.length = 0;
assert.equal((await archive({ sessions: [], current: () => false })).length, 0);
assert.equal(recoveries, 1, "only a current snapshot may resume pending archives");
assert.equal(calls.length, 0);

for (const stopAt of ["unrouted", "ask", "remind", "long-waits", "parking", "archive", "restart"] as const) {
  let valid = true;
  calls.length = 0;
  const record = (name: string) => { calls.push(name); if (name === stopAt) valid = false; };
  const settle = vm.runInNewContext(extract("./main.ts", "settle"), {
    failUnroutedRounds: () => record("unrouted"),
    closeRoutedExpos: () => {}, routeLateLaunches: () => {},
    phase: () => {},
    askForMoves: () => record("ask"),
    remindToHandOffAll: () => record("remind"),
    scheduleLongWaits: () => record("long-waits"),
    settleParking: async () => { record("parking"); return []; }, lifecycle: {},
    settleArchiving: async () => { record("archive"); return []; }, finishDone: () => {},
    chaseEnds: async () => [], sendFromClick: () => {},
    restartsWanted: () => ["one", "two"].map(harnessId => ({ id: harnessId, harnessId, agent: "claude", want: {} })),
    abandonStep: () => {}, restartAnswered: () => {}, wakeForRestart: () => {}, answerGap: 0,
    keep: (kept: unknown) => kept, due: () => true,
    restartNow: () => { record("restart"); return false; },
    refresh: () => calls.push("refresh"),
    process: { stderr: { write() {} } },
  });
  assert.equal(settle({ sessions: ["one", "two"].map(sessionId => ({ sessionId, address: "pane" })) }, () => valid, { expos: [], routedExpos: [] }), true);
  assert.equal(calls.at(-1), stopAt);
  assert.equal(calls.filter(name => name === stopAt).length, 1);
}
console.log("ok   automatic workflows, archive batches and settle stages stop consuming a snapshot after invalidation");

for (const [age, reported] of [[5_000, false], [200_000, false], [250_000, true]] as const) {
  const since = Date.now() - age;
  const tick = vm.runInNewContext(extract("../plugins/workflows/transitions.ts", "tickRuns"), {
    runtime: { timeout: 180_000 }, Date, error: (e: Error) => e.message,
    workflows: {
      lockAsync: async () => { throw new Error("a workflow transition is already running."); },
      lockedSince: async () => since,
    },
  });
  const results = await tick([], { timeout: 180_000 }, () => true, [{ round: "one", name: "PROJ-1", status: "running", phases: [1, 2] }]);
  assert.deepEqual(JSON.parse(JSON.stringify(results)), reported ? [{ ok: false, why: "PROJ-1: a workflow transition is already running.", stuck: { round: "one", since } }] : [],
    reported ? "a lock held past the launch wait is reported as stuck" : "a lock held within the launch wait is busy, not stuck");
}
console.log("ok   a workflow lock is reported stuck only once a launch it guards could have finished waiting");
