import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-archived-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { all, forget, freeKey, keep, noteOf, notePath, noteText, read, recordPath, refFor } =
  await import("./archived.ts");
const { archivedDir } = await import("./paths.ts");

const keeping = (key: string, at: number, more: Record<string, unknown> = {}) => ({
  key,
  cwd: join(home, "development", "worktrees", "passe", key),
  agent: "claude" as const,
  worktree: key,
  repo: "passe",
  main: join(home, "repos", "passe"),
  sessionId: `sid-${key}`,
  head: "a".repeat(40),
  headRef: refFor(key, "head"),
  archivedAt: at,
  ...more,
});

try {
  assert.deepEqual(all(), []);
  assert.equal(read("nothing"), undefined);
  assert.equal(freeKey("pane-layout"), "pane-layout");

  const first = keep(keeping("pane-layout", 1_000, { branch: "feat/panes" }), "# Handoff\n\nThe panes clip at 500px.\nRun the replica first.\n");
  assert.equal(first.key, "pane-layout");
  assert.equal(existsSync(recordPath("pane-layout")), true);
  assert.equal(existsSync(notePath("pane-layout")), true);
  assert.equal(first.note, "The panes clip at 500px. Run the replica first.");
  console.log("ok   a kept record writes its json and its note, and the note is read back as two lines");

  assert.equal(refFor("pane-layout", "head"), "refs/passe/archived/pane-layout/head");
  assert.equal(refFor("pane-layout", "stash"), "refs/passe/archived/pane-layout/stash");
  console.log("ok   the pinned refs are named under the key");

  assert.equal(freeKey("pane-layout"), "pane-layout-2");
  keep(keeping("pane-layout-2", 1_500));
  assert.equal(freeKey("pane-layout"), "pane-layout-3");
  assert.equal(freeKey(""), "session");
  console.log("ok   a taken key steps aside rather than overwriting");

  keep(keeping("archived-sessions", 3_000, { stash: "b".repeat(40), stashRef: refFor("archived-sessions", "stash"), fromTip: true }), "");
  assert.deepEqual(all().map((one) => one.key), ["archived-sessions", "pane-layout-2", "pane-layout"]);
  console.log("ok   the list is newest-archived first");

  assert.equal(read("archived-sessions")?.note, undefined);
  assert.equal(noteText("archived-sessions"), "");
  assert.equal(noteOf("pane-layout-2"), undefined);
  assert.equal(noteText("pane-layout-2"), undefined);
  console.log("ok   an empty note and a missing note both read as no note");

  writeFileSync(recordPath("half"), "{ not json");
  assert.equal(read("half"), undefined);
  writeFileSync(recordPath("thin"), JSON.stringify({ key: "thin", cwd: "/x" }));
  assert.equal(read("thin"), undefined);
  assert.deepEqual(all().map((one) => one.key), ["archived-sessions", "pane-layout-2", "pane-layout"]);
  console.log("ok   an unreadable or incomplete record is skipped rather than thrown");

  const back = read("archived-sessions")!;
  assert.equal(back.stash, "b".repeat(40));
  assert.equal(back.stashRef, "refs/passe/archived/archived-sessions/stash");
  assert.equal(back.fromTip, true);
  assert.equal(back.branch, undefined);
  assert.equal(back.agent, "claude");
  assert.equal(read("pane-layout-2")?.fromTip, undefined);
  console.log("ok   the optional fields survive a round trip and absent ones stay absent");

  forget("pane-layout");
  assert.equal(existsSync(recordPath("pane-layout")), false);
  assert.equal(existsSync(notePath("pane-layout")), false);
  assert.equal(read("pane-layout"), undefined);
  forget("pane-layout");
  console.log("ok   forgetting takes both files and does not mind being asked twice");

  rmSync(archivedDir(), { recursive: true, force: true });
  assert.deepEqual(all(), []);
  console.log("ok   no archived directory at all is an empty list");

  console.log("\nall ok");
} finally {
  rmSync(home, { recursive: true, force: true });
}
