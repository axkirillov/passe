import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readyOf } from "../../src/actions.ts";
import { notePath } from "../../src/parked.ts";
import { parkedDir } from "../../src/paths.ts";
import { wakeDetail } from "./detail.ts";

const home = mkdtempSync(join(tmpdir(), "passe-wake-detail-"));
const previous = process.env.RELAY_QUEUE_DIR;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
try {
  mkdirSync(parkedDir(), { recursive: true });
  const task = join(home, "request.md");
  writeFileSync(task, "---\nstate: open\n---\n# Keep the listener healthy\n");
  const note = "Why wake: Stops pod restarts; watch the rollout.\n\nFull handoff with the next check.\n";
  writeFileSync(notePath("tree"), note);
  const record = { key: "tree", mode: "park" as const, cwd: home, worktree: "tree", agent: "pi" as const, repo: "backend", sessionId: "s", pid: 1, askedAt: 1, parkedAt: 2, readyAt: 3, wake: { at: 3 }, task, pr: { number: 7, url: "u" }, workflowPhase: "verify", model: "model", effort: "high" };
  const [ready] = readyOf([record], wakeDetail);
  assert.equal(ready.taskTitle, "Keep the listener healthy");
  assert.equal(ready.impact, "Stops pod restarts; watch the rollout.");
  assert.equal(ready.handoff, note);
  assert.equal(ready.meta, "backend · PR #7 · verify · model · high");
  writeFileSync(notePath("tree"), "Older handoff without a summary.");
  assert.equal(wakeDetail(record).impact, undefined);
  assert.equal(wakeDetail(record).handoff, "Older handoff without a summary.");
} finally {
  if (previous === undefined) delete process.env.RELAY_QUEUE_DIR;
  else process.env.RELAY_QUEUE_DIR = previous;
  rmSync(home, { recursive: true, force: true });
}
console.log("ok   ready rows use the request, saved handoff and existing workflow details without inventing an impact");
