import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { readyOf, type Ready } from "./actions.ts";
import { keyOf as parkKeyOf, read as parkedRecord, recordPath, unschedule, type Parked } from "./parked.ts";
import { parkedDir } from "./paths.ts";
import { bundledWaiting } from "./waiting.ts";

const source = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const main = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "main") as ts.FunctionDeclaration;
const names = new Set(["openWake", "readyRecords", "sendReady", "parkScheduled", "scheduledSession", "occupiedParkKeys"]);
const selected = main.body!.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name?.text ?? ""));
assert.equal(selected.length, names.size);
const js = ts.transpileModule(selected.map(node => node.getText(source)).join("\n") + "\nopenWake;", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const checkWakeNames = new Set(["occupiedParkKeys", "checkWakes"]);
const checkWakeSelected = main.body!.statements.filter(node => ts.isFunctionDeclaration(node) && checkWakeNames.has(node.name?.text ?? ""));
assert.equal(checkWakeSelected.length, checkWakeNames.size);
const checkWakesJs = ts.transpileModule(checkWakeSelected.map(node => node.getText(source)).join("\n") + "\ncheckWakes;", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const home = mkdtempSync(join(tmpdir(), "passe-wake-refresh-"));
const previousQueue = process.env.RELAY_QUEUE_DIR;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests, relayFixture } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
const waitHost = await import("./waiting.ts");
waitHost.useWakeConditions([relayFixture.wakeCondition]);

try {
  mkdirSync(parkedDir(), { recursive: true });
  const scheduled: Parked[] = ["first", "second"].map((key, index) => ({
    key, mode: "park", cwd: join(home, key), agent: "pi", worktree: key, sessionId: key,
    pid: 1, askedAt: 1, parkedAt: 2, wake: { at: 3 }, readyAt: 4 + index,
  }));
  const save = (record: Parked) => writeFileSync(recordPath(record.key), JSON.stringify(record));
  scheduled.forEach(save);
  const sent: { ready: Ready[]; how: { asked: boolean; fresh: boolean } }[] = [];
  const view = { webContents: { send: (channel: string, ready: Ready[], how: { asked: boolean; fresh: boolean }) => {
    assert.equal(channel, "actions:ready");
    sent.push({ ready, how });
  } } };
  let shown = 0;
  let closed = 0;
  let overlay = false;
  const context = vm.createContext({
    win: {}, quitting: false, line: { scheduled, sessions: [] }, wakingKeys: new Set<string>(),
    waking: false, wakePending: false, erroring: false, wakeSent: "", actionsView: view,
    readyOf, waiting: () => ({ wakeDetail: () => ({}) }), parkedRecord, parkKeyOf, unschedule, refresh: () => {},
    showActions: (send: (view: unknown) => void) => { shown++; send(view); },
    endActions: () => { closed++; context.waking = false; },
    overlayUp: () => overlay,
  });
  const openWake = vm.runInContext(js, context) as (asked?: boolean) => void;
  const keys = () => Array.from(sent.at(-1)!.ready, item => item.key);

  openWake();
  assert.equal(shown, 1);
  assert.deepEqual(keys(), ["first", "second"]);
  assert.equal(sent.at(-1)!.how.fresh, true);
  openWake();
  assert.equal(sent.length, 1, "an unchanged ready list is not resent");

  const park = vm.runInContext("parkScheduled", context) as (key: string, who: Parked) => { ok: boolean };
  const first = scheduled[0]!;
  assert.equal(park(first.key, scheduled[1]!).ok, false, "a stale row cannot park a different conversation");
  context.wakingKeys.add(first.key);
  assert.equal(park(first.key, first).ok, false, "parking cannot interrupt a wake already in progress");
  context.wakingKeys.clear();
  assert.ok(parkedRecord(first.key)?.wake);
  assert.equal(park(first.key, first).ok, true);
  assert.equal(parkedRecord(first.key)?.readyAt, undefined);
  assert.equal(parkedRecord(first.key)?.parkedAt, first.parkedAt);
  assert.deepEqual(keys(), ["second"], "a cached line cannot restore a woken record to the card");
  assert.equal(sent.at(-1)!.how.fresh, false);
  rmSync(recordPath("second"));
  openWake();
  assert.equal(closed, 1, "removing the last ready record closes the card");
  assert.equal(context.wakePending, false);
  openWake(true);
  assert.equal(shown, 1, "an explicit open also rejects the stale cached records");
  assert.equal(scheduled.length, 2, "the fixture retains the old asynchronous display snapshot");
  assert.ok(scheduled.every(record => record.wake));

  scheduled.forEach(save);
  context.wakingKeys.add("first");
  openWake(true);
  assert.deepEqual(keys(), ["second"], "an in-progress wake remains excluded");
  context.wakingKeys.clear();
  context.waking = false;
  overlay = true;
  openWake();
  assert.equal(context.wakePending, true);
  assert.equal(shown, 2, "an overlay defers an automatic card");
  rmSync(recordPath("first"));
  rmSync(recordPath("second"));
  overlay = false;
  openWake();
  assert.equal(context.wakePending, false, "a deferred card rechecks storage before showing");
  assert.equal(shown, 2);

  save(scheduled[0]!);
  openWake();
  assert.deepEqual(keys(), ["first"], "a fresh scheduled record can appear again");
  assert.equal(shown, 3);
  context.quitting = true;
  openWake(true);
  assert.equal(sent.length, 4);

  const occupiedCwd = join(home, "occupied");
  const freeRelayCwd = join(home, "free-relay");
  const freeTimerCwd = join(home, "free-timer");
  const recordFor = (cwd: string, wake: Parked["wake"]): Parked => ({
    key: parkKeyOf(cwd),
    mode: "park",
    cwd,
    agent: "pi",
    worktree: cwd.split("/").pop()!,
    sessionId: cwd.split("/").pop()!,
    pid: 1,
    askedAt: 1,
    parkedAt: 2,
    wake,
  });
  const occupiedRelay = recordFor(occupiedCwd, { relay: "20261201-121428-occupied" });
  const freeRelay = recordFor(freeRelayCwd, { relay: "20261201-121428-free" });
  const freeTimer = recordFor(freeTimerCwd, { at: 3 });

  let recordsOnDisk: Parked[] = [occupiedRelay, freeRelay, freeTimer];
  const checkedBatches: string[][] = [];
  const wokenAside: string[] = [];
  let refreshed = 0;
  let onCheck: ((records: Parked[]) => Parked[]) = (records) => records;
  const wakeContext = vm.createContext({
    line: null as { sessions: { cwd: string }[] } | null,
    parkKeyOf,
    passSettings: () => ({ schedule: { everySeconds: 60, timeoutSeconds: 30 } }),
    scheduledRecords: () => recordsOnDisk,
    checkingWakes: new Set<string>(),
    waiting: () => ({
      check: async ({ records }: { records: Parked[] }) => {
        checkedBatches.push(records.map(one => one.key));
        return onCheck(records);
      },
      startsAtOnce: bundledWaiting().startsAtOnce,
    }),
    wakeAside: (key: string) => wokenAside.push(key),
    wakePending: false,
    refresh: () => { refreshed++; },
    process: { stderr: { write: () => true } },
  });
  const checkWakes = vm.runInContext(checkWakesJs, wakeContext) as () => Promise<void>;

  await checkWakes();
  assert.deepEqual(checkedBatches, [], "checkWakes waits until the first line scan finishes");
  assert.deepEqual(wokenAside, []);
  assert.equal(refreshed, 0);

  wakeContext.line = { sessions: [{ cwd: occupiedCwd }] };
  onCheck = (records) => {
    wakeContext.line = { sessions: [{ cwd: occupiedCwd }, { cwd: freeRelayCwd }] };
    return records;
  };
  await checkWakes();
  assert.deepEqual(checkedBatches, [[freeRelay.key, freeTimer.key]], "occupied worktrees are excluded before checking schedules");
  assert.deepEqual(wokenAside, [], "a relay wake whose worktree became occupied during checkSchedules is not woken");
  assert.equal(wakeContext.wakePending, true, "an unoccupied non-relay wake still opens the wake card");
  assert.equal(refreshed, 1);

  wakeContext.wakePending = false;
  recordsOnDisk = [freeRelay];
  wakeContext.line = { sessions: [] };
  onCheck = (records) => records;
  await checkWakes();
  assert.deepEqual(wokenAside, [freeRelay.key], "an unoccupied answered relay wake is woken automatically");
  assert.equal(wakeContext.wakePending, false);
  assert.equal(refreshed, 2);

  wakeContext.line = { sessions: [{ cwd: freeRelayCwd }] };
  await checkWakes();
  assert.equal(checkedBatches.length, 2, "when every scheduled worktree is occupied, checkSchedules is skipped");
  assert.equal(refreshed, 2);

  console.log("ok   wake cards recheck current records while async refreshes retain an older line");
} finally {
  if (previousQueue === undefined) delete process.env.RELAY_QUEUE_DIR;
  else process.env.RELAY_QUEUE_DIR = previousQueue;
  rmSync(home, { recursive: true, force: true });
}
