import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-artifact-expiry-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
const { expireArtifacts, largeArtifactBytes } = await import("./artifact-expiry.ts");
const { start } = await import("./log.ts");
const { ask, settled } = await import("./parked.ts");
const { artifactsDir, logDir, parkedDir, taskDir } = await import("./paths.ts");
const { endReplacedParks } = await import("./parked-records.ts");
const { changeState, createRecord, readRecord, recordsHome } = await import("./session-record.ts");
const { endSession, rememberSession } = await import("./task-history.ts");

const day = 24 * 60 * 60 * 1000;
const now = 1_800_000_000_000;
const old = now - 40 * day;

function file(path: string, bytes: number, at = old) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "");
  truncateSync(path, bytes);
  utimesSync(path, at / 1000, at / 1000);
}

function task(name: string, endedAt = old) {
  const id = `20261101-120000-${name}`;
  const log = start(id, "Measure it");
  const session = { agent: "claude", sessionId: `sid-${name}`, cwd: join(home, "trees", name), startedAt: endedAt - day };
  rememberSession(id, session, undefined, undefined, endedAt);
  endSession(id, session, endedAt);
  const folder = artifactsDir(id);
  file(join(folder, "capture.bin"), largeArtifactBytes);
  return { id, log, session, folder };
}

try {
  const finished = task("finished");
  file(join(finished.folder, "notes.md"), 200);
  file(join(finished.folder, "parts", "one.bin"), largeArtifactBytes / 2);
  file(join(finished.folder, "parts", "deep", "two.bin"), largeArtifactBytes / 2);
  for (const path of ["parts/deep", "parts"]) utimesSync(join(finished.folder, path), old / 1000, old / 1000);
  file(join(finished.folder, "fresh.bin"), largeArtifactBytes, now - day);
  file(join(home, "elsewhere.bin"), largeArtifactBytes);
  symlinkSync(join(home, "elsewhere.bin"), join(finished.folder, "link.bin"));

  const recent = task("recent", now - day);
  const running = task("running");
  createRecord({ origin: "launched", agent: "claude", harnessId: running.session.sessionId, task: running.id, state: "live", run: { worktree: running.session.cwd, startedAt: old } }, { cause: "test", by: "window" });
  const parked = task("parked");
  const request = ask({ mode: "park", cwd: parked.session.cwd, worktree: "parked", agent: "claude", sessionId: parked.session.sessionId, pid: 30, log: parked.log });
  assert.ok(settled(request.key));

  const entry = { cause: "test", by: "window" } as const;
  const stopRecord = (one: ReturnType<typeof task>) => {
    const { id } = createRecord({ origin: "launched", agent: "claude", harnessId: one.session.sessionId, task: one.id, state: "live", run: { worktree: one.session.cwd, startedAt: old } }, entry, old);
    for (const state of ["leaving", "parked"] as const) assert.ok(changeState(id, state, entry, {}, old).ok);
    return { id };
  };
  const stillParked = stopRecord(parked);
  const woken = task("woken");
  const wokenRecord = stopRecord(woken);
  const justWoken = task("just-woken");
  const justWokenRecord = stopRecord(justWoken);
  const heir = createRecord({ origin: "launched", agent: "claude", harnessId: "sid-heir", previous: justWokenRecord.id, state: "live", run: { worktree: justWoken.session.cwd, startedAt: now - day / 2 } }, entry, now);
  assert.ok(changeState(heir.id, "ended", entry, {}, now).ok);
  assert.deepEqual(await endReplacedParks(now), [wokenRecord.id]);
  assert.deepEqual([stillParked, wokenRecord, justWokenRecord].map(({ id }) => readRecord(id)?.state), ["parked", "ended", "parked"]);
  console.log("ok   a parked record ends a day after its session was replaced, and stays while the session is parked");

  const unknown = artifactsDir("20261101-120000-unknown");
  file(join(unknown, "unknown.bin"), largeArtifactBytes);
  const unconfirmed = task("unconfirmed");
  rememberSession(unconfirmed.id, unconfirmed.session, undefined, undefined, old);
  const linked = task("linked");
  const shared = join(home, "shared");
  renameSync(linked.folder, shared);
  symlinkSync(shared, linked.folder);
  const linkedTask = task("linked-task");
  const external = join(home, "external");
  renameSync(taskDir(linkedTask.id), external);
  symlinkSync(external, taskDir(linkedTask.id));

  const trashed: string[] = [];
  const dispose = async (path: string) => {
    trashed.push(path);
    rmSync(path, { recursive: true });
  };
  assert.deepEqual(await expireArtifacts(0, dispose, now), { gone: [], failed: [] });
  assert.deepEqual(trashed, []);
  console.log("ok   nothing expires while the setting is off");

  const swept = await expireArtifacts(30, dispose, now);
  assert.deepEqual(swept.failed, []);
  assert.deepEqual(swept.gone.sort(), [`${finished.id}/capture.bin`, `${finished.id}/parts`, `${woken.id}/capture.bin`]);
  assert.deepEqual(readdirSync(finished.folder).sort(), ["fresh.bin", "link.bin", "notes.md"]);
  assert.ok(existsSync(join(home, "elsewhere.bin")));
  assert.ok(existsSync(join(unknown, "unknown.bin")));
  assert.ok(existsSync(logDir(finished.id)));
  console.log("ok   large old artifacts of a finished task expire; small, new and linked files stay");

  for (const kept of [recent, running, parked, justWoken, unconfirmed, linked, linkedTask]) assert.ok(existsSync(join(kept.folder, "capture.bin")), kept.id);
  console.log("ok   recent, running and parked tasks keep their artifacts");

  const stuck = task("stuck");
  const broken = join(parkedDir(), "broken.json");
  writeFileSync(broken, "{");
  const uncertain = await expireArtifacts(30, dispose, now);
  assert.deepEqual(uncertain.gone, []);
  assert.ok(uncertain.failed.some(message => message.includes("broken.json")));
  rmSync(broken);
  const savedRecords = join(home, "saved-records");
  renameSync(recordsHome(), savedRecords);
  writeFileSync(recordsHome(), "");
  const unreadable = await expireArtifacts(30, dispose, now);
  assert.deepEqual(unreadable.gone, []);
  assert.ok(unreadable.failed.some(message => message.includes(stuck.id)));
  assert.ok(existsSync(join(stuck.folder, "capture.bin")));
  rmSync(recordsHome());
  renameSync(savedRecords, recordsHome());
  const refused = await expireArtifacts(30, async () => { throw new Error("no trash"); }, now);
  assert.deepEqual(refused, { gone: [], failed: [`${stuck.id}/capture.bin: no trash`] });
  console.log("ok   an artifact that could not be moved is reported");
} finally { rmSync(home, { recursive: true, force: true }); }
