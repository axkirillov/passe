import type { PastRequest, RequestAnswer } from "./plugin-api.ts";
import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";


const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-task-history-lookups-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { start, claim } = await import("./log.ts");
const { roundDir } = await import("./paths.ts");
const { taskHistory, rememberSession } = await import("./task-history.ts");
const originalRead = fs.readFileSync;
const count = 30;
const id = "20261001-100000-task-00";
const cwd = join(home, "removed-tree-0");

try {
  for (let i = 0; i < count; i++) {
    const task = `20261001-100000-task-${String(i).padStart(2, "0")}`;
    start(task, `Task ${i}`);
    mkdirSync(roundDir(task), { recursive: true });
    writeFileSync(join(roundDir(task), "worktree"), join(home, `removed-tree-${i}`));
  }
  rememberSession(id, { agent: "pi", sessionId: "first", cwd, startedAt: 1 });
  const rounds: PastRequest[] = Array.from({ length: 20 }, (_, i) => ({
    id: `relay-${i}`, dir: "/unused", document: "Review", taskPath: cwd, openedAt: 100 + i,
  }));
  let reads = 0;
  fs.readFileSync = ((...args: Parameters<typeof fs.readFileSync>) => {
    if (String(args[0]).endsWith("/worktree")) reads++;
    return originalRead(...args);
  }) as typeof fs.readFileSync;
  syncBuiltinESMExports();
  assert.equal(taskHistory(id, [], rounds).requests.length, rounds.length);
  assert.ok(reads <= count + 1, `one worktree index serves every relay, not ${reads} reads`);
  fs.readFileSync = originalRead;
  syncBuiltinESMExports();

  const newer = "20261002-100000-reassigned";
  start(newer, "Reassigned without an explicit claim");
  mkdirSync(roundDir(newer), { recursive: true });
  writeFileSync(join(roundDir(newer), "worktree"), cwd);
  assert.equal(taskHistory(id, [], rounds).requests.length, 0, "the worktree index is rebuilt for each history request");
  claim(cwd, id);
  assert.equal(taskHistory(id, [], rounds).requests.length, rounds.length, "an explicit claim still takes precedence");
  console.log("ok   task history resolves each worktree once per request and never caches associations across requests");
} finally {
  fs.readFileSync = originalRead;
  syncBuiltinESMExports();
  rmSync(home, { recursive: true, force: true });
}
