import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-lineage-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { lostToBringBack, passeLineage } = await import("./record-rows.ts");
type SessionRecord = import("./session-record.ts").SessionRecord;
type Scanned = import("./record-rows.ts").Scanned;

const at = 1_000_000;
const record = (id: string, more: Omit<Partial<SessionRecord>, "run"> & { run?: Partial<SessionRecord["run"]> } = {}): SessionRecord => ({
  version: 1, id, origin: "launched", agent: "claude", state: "live", since: at, leaving: null, runs: 1,
  ...more,
  run: { worktree: "/w/a", startedAt: at, ...more.run },
});
const session = (more: Partial<Scanned> = {}): Scanned => ({ agent: "claude", pid: 500, cwd: "/w/a", ...more });

try {
  const handStarted = session({ pid: 900, pane: "term:@9.%9" });
  assert.equal(passeLineage([], {}).owns(handStarted, undefined), false, "a session passe did not start is not passe's");

  const foundAlone = record("found-alone", { origin: "found", run: { pid: 900, pane: "term:@9.%9" } });
  assert.equal(passeLineage([foundAlone], {}).owns(handStarted, foundAlone), false, "a found record with no launched record before it does not make a session passe's");

  const launched = record("launched", { run: { pid: 500, pane: "work:@1.%1" } });
  const lineage = passeLineage([launched], { startedAt: new Map([[500, at], [501, at]]) });
  assert.equal(lineage.owns(session({ pane: "work:@1.%1" }), launched), true, "a session matched to its launched record is passe's");
  assert.equal(lineage.owns(session({ pid: 501, pane: "work:@1.%1" }), undefined), true, "a new session in the pane of a launched one, as after /clear, is passe's");
  assert.equal(lineage.owns(session({ pid: 501, pane: "term:@9.%9" }), undefined), false, "a session in another pane is not");
  assert.equal(lineage.owns(session({ pid: 501, pane: "work:@1.%1", machine: "box" }), undefined), false, "the same pane name on another machine is not");

  const followed = record("followed", { origin: "found", previous: launched.id, state: "live", run: { pid: 502 } });
  assert.equal(passeLineage([launched, followed], {}).started(followed), true, "a found record that follows a launched one counts as started by passe");

  const lostLaunch = record("lost-launch", { state: "lost", run: { pid: 600, processStartedAt: at } });
  const back = passeLineage([lostLaunch], { startedAt: new Map([[600, at + 1_000]]) });
  assert.equal(back.owns(session({ pid: 600 }), undefined), true, "a passe process the check marked lost is passe's when it comes back");
  const reused = passeLineage([lostLaunch], { startedAt: new Map([[600, at + 60_000]]) });
  assert.equal(reused.owns(session({ pid: 600 }), undefined), false, "a later process that reused the pid is not");
  const lostUntimed = record("lost-untimed", { state: "lost", run: { pid: 601 } });
  assert.equal(passeLineage([lostUntimed], {}).owns(session({ pid: 601 }), undefined), false, "a lost record without a start time does not claim a process by pid alone");

  const starting = record("starting", { state: "starting", run: {} });
  const launching = passeLineage([starting], {});
  assert.equal(launching.owns(session({ pid: 700 }), undefined), true, "a session that appears while its launch is still starting is passe's");
  assert.equal(launching.owns(session({ pid: 700, cwd: "/w/b" }), undefined), false, "a session in another worktree is not");
  assert.equal(launching.owns(session({ pid: 700, agent: "pi" }), undefined), false, "nor a session of another agent");

  const lostFound = record("lost-found", { origin: "found", harnessId: "h-found", state: "lost", run: { worktree: "/w/f" } });
  const lostLaunched = record("lost-launched", { harnessId: "h-launched", state: "lost", run: { worktree: "/w/l" } });
  const lostAfter = record("lost-after", { origin: "found", harnessId: "h-after", previous: launched.id, state: "lost", run: { worktree: "/w/c" } });
  assert.deepEqual(
    lostToBringBack([launched, lostFound, lostLaunched, lostAfter], new Set(), (cwd) => cwd).map((one) => one.id).sort(),
    ["lost-after", "lost-launched"],
    "the was-open list offers only sessions passe started or that follow one",
  );

  console.log("ok   only sessions passe started, or that follow one, are passe's");
} finally {
  rmSync(home, { recursive: true, force: true });
}
