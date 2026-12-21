import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readyOf } from "../../src/actions.ts";
import { notePath } from "../../src/parked.ts";
import { parkedDir } from "../../src/paths.ts";
import { waitingApi } from "../../src/waiting-host.ts";
import { wakeDetail as detailWith } from "./detail.ts";

const wakeDetail = (one: Parameters<typeof detailWith>[1]) => detailWith(waitingApi(), one);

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
  assert.equal(ready.why, "its snooze ended", "the plugin says why the session is ready");
  assert.equal(wakeDetail({ ...record, wake: { command: "gh pr checks 7", waitingOn: "CI on #7" } }).why, "CI on #7");
  assert.equal(wakeDetail({ ...record, wake: { relay: "r1" } }).why, "you answered its relay window");
  assert.equal(wakeDetail({ ...record, wake: { unknown: true } }).why, "", "a wake the plugin does not know gives no reason");
  writeFileSync(notePath("tree"), "Older handoff without a summary.");
  assert.equal(wakeDetail(record).impact, undefined);
  assert.equal(wakeDetail(record).handoff, "Older handoff without a summary.");
} finally {
  if (previous === undefined) delete process.env.RELAY_QUEUE_DIR;
  else process.env.RELAY_QUEUE_DIR = previous;
  rmSync(home, { recursive: true, force: true });
}
console.log("ok   ready rows use the request, saved handoff and existing workflow details without inventing an impact");
