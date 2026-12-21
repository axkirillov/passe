import assert from "node:assert/strict";
import cp from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as pause } from "node:timers/promises";
import { promisify } from "node:util";

const home = fs.mkdtempSync(join(tmpdir(), "passe-workflow-lock-"));
const originalExec = cp.execFile;
const originalSyncExec = cp.execFileSync;
const originalStat = fsp.stat;
let delayBirth = false;
let birthError: Error | undefined;
let emptyBirth = false;
const births: { pid: number; resolve(value: { stdout: string; stderr: string }): void }[] = [];
const birth = (pid: number) => pid === process.pid ? "fixture-current-birth" : "";
let forbidSync = false;
const syncNames = ["mkdirSync", "readFileSync", "writeFileSync", "statSync", "linkSync", "rmSync"] as const;
const asyncOriginals = new Map(["mkdir", "readFile", "writeFile", "stat", "link", "rm"].map(name => [name, fsp[name as keyof typeof fsp]]));
const originals = new Map(syncNames.map(name => [name, fs[name]]));
let next = 0;
let ownLookups = 0;
function transitionLocks(module: typeof import("./folder-lock.ts")) {
  return {
    lockWorkflow: (round: string) => module.lockFolder(round, "workflow.lock", "a workflow transition"),
    lockWorkflowAsync: (round: string) => module.lockFolderAsync(round, "workflow.lock", "a workflow transition"),
  };
}
const fresh = async () => transitionLocks(await import(`./folder-lock.ts?instance=${next++}`));
function fixture() {
  const round = join(home, `round-${next++}`);
  fs.mkdirSync(round);
  const dir = join(round, "workflow.lock");
  const owner = join(dir, "owner.json");
  return { round, dir, owner, seed(value: unknown) { fs.mkdirSync(dir); fs.writeFileSync(owner, JSON.stringify(value)); } };
}
try {
  Object.defineProperty(cp, "execFileSync", { value: (_command: string, args: string[]) => {
    assert.equal(forbidSync, false, "asynchronous locking must not run a synchronous process check");
    if (Number(args[1]) === process.pid) ownLookups++;
    if (birthError) throw birthError;
    return emptyBirth ? "" : birth(Number(args[1]));
  } });
  Object.defineProperty(cp, "execFile", { value: Object.assign(() => { throw new Error("use promisified fixture"); }, {
    [promisify.custom]: (_command: string, args: string[]) => (Number(args[1]) === process.pid && ownLookups++, birthError) ? Promise.reject(birthError) : delayBirth
      ? new Promise<{ stdout: string; stderr: string }>(resolve => births.push({ pid: Number(args[1]), resolve }))
      : Promise.resolve({ stdout: emptyBirth ? "" : birth(Number(args[1])), stderr: "" }),
  }) });
  for (const name of syncNames) Object.defineProperty(fs, name, { value: (...args: unknown[]) => {
    assert.equal(forbidSync, false, `asynchronous locking must not call ${name}`);
    return Reflect.apply(originals.get(name)!, fs, args);
  } });
  syncBuiltinESMExports();
  const { lockWorkflow, lockWorkflowAsync } = transitionLocks(await import("./folder-lock.ts"));

  for (const acquire of [async (round: string) => lockWorkflow(round), lockWorkflowAsync]) {
    const f = fixture();
    const release = await acquire(f.round);
    const owned = JSON.parse(fs.readFileSync(f.owner, "utf8"));
    assert.equal(owned.pid, process.pid);
    assert.equal(owned.birth, birth(process.pid));
    assert.equal(typeof owned.token, "string");
    assert.equal(fs.statSync(f.owner).mode & 0o777, 0o600);
    assert.throws(() => lockWorkflow(f.round), /already running/);
    await assert.rejects(lockWorkflowAsync(f.round), /already running/);
    await release();
    assert.equal(fs.existsSync(f.dir), false);
    await release();

    for (const previous of [{ pid: 2147483647, birth: "dead" }, { pid: process.pid, birth: "previous-process" }]) {
      f.seed(previous);
      const recovered = await acquire(f.round);
      assert.equal(JSON.parse(fs.readFileSync(f.owner, "utf8")).birth, birth(process.pid));
      await recovered();
    }
    fs.mkdirSync(f.dir);
    await assert.rejects(acquire(f.round), /already running/, "an incompletely published young owner is not stale");
    fs.utimesSync(f.dir, new Date(0), new Date(0));
    const recovered = await acquire(f.round);
    await recovered();
    f.seed({ pid: 2147483647, birth: "dead" });
    fs.mkdirSync(join(f.dir, "reaping"));
    await assert.rejects(acquire(f.round), /recovery or publication is already in progress/);
    fs.utimesSync(join(f.dir, "reaping"), new Date(0), new Date(0));
    const reclaimed = await acquire(f.round);
    assert.equal(JSON.parse(fs.readFileSync(f.owner, "utf8")).birth, birth(process.pid), "a marker left by a killed process is cleared after a minute");
    assert.deepEqual(fs.readdirSync(f.dir), ["owner.json"]);
    await reclaimed();
    fs.mkdirSync(f.dir);
    fs.mkdirSync(join(f.dir, "reaping"));
    fs.utimesSync(join(f.dir, "reaping"), new Date(0), new Date(0));
    fs.utimesSync(f.dir, new Date(0), new Date(0));
    const ownerless = await acquire(f.round);
    assert.equal(JSON.parse(fs.readFileSync(f.owner, "utf8")).birth, birth(process.pid), "a lock killed before its owner was written is recovered");
    await ownerless();

    const oldRelease = await acquire(f.round);
    fs.rmSync(f.dir, { recursive: true });
    const newRelease = await acquire(f.round);
    const token = JSON.parse(fs.readFileSync(f.owner, "utf8")).token;
    await oldRelease();
    assert.equal(JSON.parse(fs.readFileSync(f.owner, "utf8")).token, token, "an old releaser cannot remove another owner's lock");
    await newRelease();
  }

  for (const kind of ["sync", "async"] as const) {
    const lock = await fresh();
    const acquire = kind === "sync" ? async (round: string) => lock.lockWorkflow(round) : lock.lockWorkflowAsync;
    for (const failure of ["error", "empty"] as const) {
      const held = fixture();
      held.seed({ pid: process.pid, birth: birth(process.pid), token: "live-owner" });
      fs.utimesSync(held.dir, new Date(0), new Date(0));
      birthError = failure === "error" ? new Error("process lookup failed") : undefined;
      emptyBirth = failure === "empty";
      await assert.rejects(acquire(held.round));
      assert.equal(JSON.parse(fs.readFileSync(held.owner, "utf8")).token, "live-owner", "failed process inspection cannot remove a live owner, even on an old lock");
      birthError = undefined;
      emptyBirth = false;
    }
    const own = fixture();
    emptyBirth = true;
    await assert.rejects(acquire(own.round));
    emptyBirth = false;
    assert.equal(fs.existsSync(own.owner), false, "unknown own birth must never be published");
    if (fs.existsSync(own.dir)) {
      await assert.rejects(acquire(own.round), /already running/);
      fs.utimesSync(own.dir, new Date(0), new Date(0));
    }
    await (await acquire(own.round))();
  }

  const repeated = fixture();
  const once = await lockWorkflowAsync(repeated.round);
  const firstRelease = once();
  assert.equal(once(), firstRelease, "overlapping releases share one removal instead of racing a new owner");
  await firstRelease;
  const nextRelease = await lockWorkflowAsync(repeated.round);
  await once();
  assert.equal(fs.existsSync(repeated.owner), true);
  await nextRelease();

  for (const kind of ["sync", "async"] as const) {
    const lock = await fresh();
    const acquire = kind === "sync" ? async (round: string) => lock.lockWorkflow(round) : lock.lockWorkflowAsync;
    ownLookups = 0;
    for (let round = 0; round < 3; round++) await (await acquire(fixture().round))();
    assert.equal(ownLookups, 1, `${kind} locking asks ps for passe's own start time once, not on every lock`);
  }

  const f = fixture();
  const delayed = await fresh();
  delayBirth = true;
  forbidSync = true;
  const acquiring = delayed.lockWorkflowAsync(f.round);
  for (let tries = 0; !births.length && tries < 1000; tries++) await pause();
  assert.equal(births.length, 1);
  assert.equal(births[0].pid, process.pid);
  forbidSync = false;
  assert.throws(() => delayed.lockWorkflow(f.round), /already running/);
  fs.utimesSync(f.dir, new Date(0), new Date(0));
  assert.throws(() => delayed.lockWorkflow(f.round), /already in progress/, "even an old unpublished lock is protected while publication is in progress");
  forbidSync = true;
  let timerRan = false;
  await pause().then(() => { timerRan = true; });
  assert.equal(timerRan, true, "input-loop timers can run while the owner process is inspected");
  births.shift()!.resolve({ stdout: birth(process.pid), stderr: "" });
  const release = await acquiring;
  await release();
  forbidSync = false;
  assert.equal(fs.existsSync(f.dir), false);
  delayBirth = false;

  for (const [acquire, target, methods] of [
    [async (round: string) => lockWorkflow(round), fs, ["writeFileSync", "linkSync"]],
    [lockWorkflowAsync, fsp, ["writeFile", "link"]],
  ] as const) {
    for (const method of methods) {
      const f = fixture();
      const original = Reflect.get(target, method);
      Object.defineProperty(target, method, { value: () => { throw Object.assign(new Error("publication failed"), { code: "EIO" }); } });
      syncBuiltinESMExports();
      try { await assert.rejects(acquire(f.round), /publication failed/); }
      finally { Object.defineProperty(target, method, { value: original }); syncBuiltinESMExports(); }
      assert.deepEqual(fs.readdirSync(f.dir), [], "failed publication cleans temporary files and its marker");
      await assert.rejects(acquire(f.round), /already running/);
      fs.utimesSync(f.dir, new Date(0), new Date(0));
      await (await acquire(f.round))();
      assert.equal(fs.existsSync(f.dir), false, "failed publication remains recoverable after grace");
    }
  }

  for (const [acquire, target, method] of [
    [async (round: string) => lockWorkflow(round), fs, "linkSync"],
    [lockWorkflowAsync, fsp, "link"],
  ] as const) {
    for (const changed of ["removed", "published"] as const) {
      const f = fixture();
      const original = Reflect.get(target, method);
      Object.defineProperty(target, method, { value: (...args: unknown[]) => {
        if (changed === "removed") fs.rmSync(f.dir, { recursive: true });
        else fs.writeFileSync(f.owner, JSON.stringify({ pid: process.pid, birth: birth(process.pid), token: "other-owner" }));
        return Reflect.apply(original, target, args);
      } });
      syncBuiltinESMExports();
      try { await assert.rejects(acquire(f.round), changed === "removed" ? /ENOENT/ : /EEXIST/); }
      finally { Object.defineProperty(target, method, { value: original }); syncBuiltinESMExports(); }
      if (changed === "removed") assert.equal(fs.existsSync(f.dir), false, "publication never recreates a vanished lock directory");
      else {
        assert.equal(JSON.parse(fs.readFileSync(f.owner, "utf8")).token, "other-owner", "atomic publication never overwrites an existing owner");
        assert.deepEqual(fs.readdirSync(f.dir), ["owner.json"]);
      }
    }
  }

  for (const [acquire, target, method] of [
    [async (round: string) => lockWorkflow(round), fs, "rmSync"],
    [lockWorkflowAsync, fsp, "rm"],
  ] as const) {
    for (const failedCleanup of ["temporary", "marker"] as const) {
      const f = fixture();
      const original = Reflect.get(target, method);
      Object.defineProperty(target, method, { value: (path: string, ...args: unknown[]) => {
        if (failedCleanup === "temporary" ? path.endsWith(".tmp") : path === join(f.dir, "reaping")) throw Object.assign(new Error("cleanup failed"), { code: "EIO" });
        return Reflect.apply(original, target, [path, ...args]);
      } });
      syncBuiltinESMExports();
      let release: (() => void | Promise<void>) | undefined;
      try { release = await acquire(f.round); }
      finally { Object.defineProperty(target, method, { value: original }); syncBuiltinESMExports(); }
      assert.equal(JSON.parse(fs.readFileSync(f.owner, "utf8")).pid, process.pid, "cleanup failure after publication still returns the owned lease");
      await release();
      assert.equal(fs.existsSync(f.dir), false, "release removes leftover publication files");
    }
  }

  const unreadable = fixture();
  unreadable.seed({ pid: process.pid, birth: birth(process.pid), token: "unreadable-owner" });
  fs.utimesSync(unreadable.dir, new Date(0), new Date(0));
  for (const [acquire, target, method] of [
    [async (round: string) => lockWorkflow(round), fs, "readFileSync"],
    [lockWorkflowAsync, fsp, "readFile"],
  ] as const) {
    const original = Reflect.get(target, method);
    Object.defineProperty(target, method, { value: () => { throw Object.assign(new Error("cannot read owner"), { code: "EACCES" }); } });
    syncBuiltinESMExports();
    try { await assert.rejects(acquire(unreadable.round), /cannot read owner/); }
    finally { Object.defineProperty(target, method, { value: original }); syncBuiltinESMExports(); }
    assert.equal(JSON.parse(fs.readFileSync(unreadable.owner, "utf8")).token, "unreadable-owner");
  }

  const newlyPublished = fixture();
  fs.mkdirSync(newlyPublished.dir);
  fs.utimesSync(newlyPublished.dir, new Date(0), new Date(0));
  const originalMkdir = fsp.mkdir;
  Object.defineProperty(fsp, "mkdir", { value: async (...args: Parameters<typeof originalMkdir>) => {
    if (args[0] === join(newlyPublished.dir, "reaping")) fs.writeFileSync(newlyPublished.owner, JSON.stringify({ pid: process.pid, birth: birth(process.pid), token: "just-published" }));
    return originalMkdir(...args);
  } });
  syncBuiltinESMExports();
  try { await assert.rejects(lockWorkflowAsync(newlyPublished.round), /already running/); }
  finally { Object.defineProperty(fsp, "mkdir", { value: originalMkdir }); syncBuiltinESMExports(); }
  assert.equal(JSON.parse(fs.readFileSync(newlyPublished.owner, "utf8")).token, "just-published", "recovery revalidates ownership after obtaining its marker");
  assert.equal(fs.existsSync(join(newlyPublished.dir, "reaping")), true, "an uncertain recovery leaves its marker for the current owner to release or for inspection");

  const contested = fixture();
  const settled = await Promise.allSettled([lockWorkflowAsync(contested.round), lockWorkflowAsync(contested.round)]);
  const winners = settled.filter((one): one is PromiseFulfilledResult<() => Promise<void>> => one.status === "fulfilled");
  assert.equal(winners.length, 1);
  await winners[0].value();

  const replaced = fixture();
  replaced.seed({ pid: 2147483647, birth: "dead" });
  let observations = 0;
  Object.defineProperty(fsp, "stat", { value: async (...args: Parameters<typeof originalStat>) => {
    const value = await originalStat(...args);
    if (args[0] === replaced.dir && ++observations === 2) return { ...value, ino: Number(value.ino) + 1 };
    return value;
  } });
  syncBuiltinESMExports();
  await assert.rejects(lockWorkflowAsync(replaced.round), /acquired the lock during recovery/);
  assert.equal(fs.existsSync(replaced.owner), true);
  assert.equal(fs.existsSync(join(replaced.dir, "reaping")), true, "an obsolete recoverer must not remove a marker from a different lock generation");
  console.log("ok   sync/async lock compatibility, fail-closed process checks, atomic publication failures, fresh recovery, idempotent release, contention, inode races and nonblocking I/O");
} finally {
  forbidSync = false;
  Object.defineProperty(cp, "execFile", { value: originalExec });
  Object.defineProperty(cp, "execFileSync", { value: originalSyncExec });
  for (const [name, original] of asyncOriginals) Object.defineProperty(fsp, name, { value: original });
  for (const [name, original] of originals) Object.defineProperty(fs, name, { value: original });
  syncBuiltinESMExports();
  fs.rmSync(home, { recursive: true, force: true });
}
