import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./fixture-workflow-host.ts";
import assert from "node:assert/strict";
import { blockedWorkflowUpdates, type Block } from "../plugins/workflows/blocked-workflows.ts";
import { hostAddress } from "./session-host.ts";
import type { Run } from "../plugins/workflows/workflow-run.ts";

const home = mkdtempSync(join(tmpdir(), "passe-blocked-"));
process.on("exit", () => rmSync(home, { recursive: true, force: true }));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "session-host");

const run = (round: string, status: Run["status"], why?: string): Run => ({
  version: 1, id: round, name: "feature", round, log: "", index: 0, completed: [], status,
  phases: [{ name: "research", agent: "claude", model: "opus", effort: "medium", instruction: "Research." }],
  ...(why ? { why } : {}),
});
const shown = (path: string) => `~${path}`;
const reported = new Map<string, Block>();

assert.deepEqual(blockedWorkflowUpdates([run("/a", "running"), run("/b", "blocked", "fetch failed")], reported, shown), [
  { id: "workflow:/b", state: "attention", title: "Workflow blocked", target: "~/b", detail: "feature · research: fetch failed", error: "workflow-blocked:/b" },
]);
assert.deepEqual(blockedWorkflowUpdates([run("/b", "blocked", "fetch failed")], reported, shown), [], "the same block is posted once");

const changed = blockedWorkflowUpdates([run("/b", "blocked", "still failing")], reported, shown);
assert.equal(changed.length, 1, "a new reason is posted again");
assert.equal(changed[0].detail, "feature · research: still failing");

assert.deepEqual(blockedWorkflowUpdates([run("/b", "running")], reported, shown), [
  { id: "workflow:/b", state: "success", title: "Workflow unblocked", detail: "feature · research: still failing" },
]);
assert.equal(reported.size, 0);

const withoutReason = blockedWorkflowUpdates([run("/c", "blocked")], reported, shown);
assert.equal(withoutReason[0].detail, "feature · research: workflow blocked");
assert.deepEqual(blockedWorkflowUpdates([], reported, shown).map((update) => update.state), ["success"], "a run that is gone is unblocked");

reported.clear();
assert.equal(blockedWorkflowUpdates([run("/c", "blocked")], reported, shown).length, 1, "a cleared memory posts the block again, as after a restart");

const dismissed = new Map([["/d", "feature · research: fetch failed"]]);
const remembered = (round: string) => dismissed.get(round);
reported.clear();
assert.deepEqual(blockedWorkflowUpdates([run("/d", "blocked", "fetch failed")], reported, shown, remembered), [], "a dismissed block stays dismissed after a restart");
assert.equal(blockedWorkflowUpdates([run("/d", "blocked", "a new reason")], reported, shown, remembered).length, 1, "a dismissed block comes back when its reason changes");

const stuck = (ready?: true): Run => ({ ...run("/f", "blocked", "workflow successor s:@1.%1 is not ready"),
  pending: { id: "p", source: { pid: 1, sessionId: "s", cwd: "/t", agent: "claude" }, index: 1, cwd: "/t", prompt: "", started: 0, target: "s:@1.%1", ...(ready ? { ready } : {}) } });
const paneRun = stuck();
paneRun.pending!.source.address = "s:@0.%0";
const pane = blockedWorkflowUpdates([paneRun], new Map(), shown, () => undefined)[0];
assert.equal(pane.action, "Retry", "a handoff whose successor never became ready offers Retry");
assert.equal(pane.detail, "feature · research: workflow successor s:@1.%1 is not ready");
assert.equal(blockedWorkflowUpdates([stuck(true)], new Map(), shown, () => undefined)[0].action, undefined, "a committed successor offers no Retry");
assert.equal(blockedWorkflowUpdates([run("/g", "blocked", "fetch failed")], new Map(), shown, () => undefined)[0].action, undefined, "a block with no pending handoff offers no Retry");

const hosted = stuck();
const pending = hosted.pending!;
pending.target = hostAddress("ab021ce4-480c-4861-b012-c7ce8325af21", "box");
hosted.why = `Could not confirm launch on box for ${pending.target}.`;
const reason = `feature · research: ${hosted.why}`;
assert.equal(blockedWorkflowUpdates([hosted], new Map(), shown)[0].detail, reason, "a first launch has no source session to restore");
pending.source.address = "s:@1.%1";
const notices = new Map<string, Block>();
const notice = blockedWorkflowUpdates([hosted], notices, shown)[0];
assert.equal(notice.action, "Retry");
assert.equal(notice.id, `successor:${pending.target}`);
assert.equal(notice.error, notice.id);
assert.equal(notice.actionRecord, pending.target);
const another = { ...hosted, round: "/other", why: "Another report" };
const conflict = blockedWorkflowUpdates([hosted, another], new Map(), shown);
assert.equal(conflict.length, 1);
assert.ok(conflict[0].detail?.includes("Another report"));
assert.equal(conflict[0].action, undefined, "ambiguous owners cannot be retried");
const different = { ...another, pending: { ...pending, target: hostAddress("ab021ce4-480c-4861-b012-c7ce8325af21") } };
assert.equal(blockedWorkflowUpdates([hosted, different], new Map(), shown).length, 2, "the machine is part of the address");
assert.equal(notice.detail, `${reason}\nRetry can cancel the launch before its worker starts and restore the source session without duplicating work.`);
assert.deepEqual(blockedWorkflowUpdates([hosted], notices, shown), []);
assert.deepEqual(blockedWorkflowUpdates([hosted], new Map(), shown, () => reason), [], "guidance does not change the dismissal key");
assert.equal(blockedWorkflowUpdates([], notices, shown)[0].detail, reason, "the resolved notice drops the Retry instructions");
pending.ready = true;
assert.equal(blockedWorkflowUpdates([hosted], new Map(), shown)[0].detail, reason);

const missing = (round: string, orphaned: number): Run => ({ ...run(round, "blocked", "the workflow's current session is missing; no replacement was started."), orphaned });
const quietly = new Map<string, Block>();
assert.deepEqual(blockedWorkflowUpdates([missing("/e", 1_000)], quietly, shown, () => undefined, 1_000 + 59_999), [], "a session restarting in its pane is not reported yet");
assert.deepEqual(blockedWorkflowUpdates([run("/e", "running")], quietly, shown, () => undefined, 1_000 + 59_999), [], "a session that came back in time leaves no trace");
assert.equal(blockedWorkflowUpdates([missing("/e", 1_000)], quietly, shown, () => undefined, 1_000 + 60_000).length, 1, "a session missing for a minute is reported");

const exitedRound = missing("/h", 1_000);
exitedRound.owner = { pid: 1, sessionId: "s", cwd: "/t", agent: "codex", address: hostAddress("ab021ce4-480c-4861-b012-c7ce8325af21", "box") };
const resumable = { "/h": "20261218-092721-1jep" };
const offered = blockedWorkflowUpdates([exitedRound], new Map(), shown, () => undefined, 1_000 + 60_000, new Set(), resumable)[0];
assert.equal(offered.action, "Resume", "a workflow whose owner run exited offers Resume");
assert.equal(offered.actionRecord, "20261218-092721-1jep");
assert.equal(offered.exclusiveAction, true);
assert.ok(offered.detail?.includes("Resume checks that box answers"), "the guidance names the machine");
assert.equal(blockedWorkflowUpdates([exitedRound], new Map(), shown, () => undefined, 1_000 + 60_000)[0].action, undefined, "an owner without a confirmed exit offers no Resume");
const offers = new Map<string, Block>();
blockedWorkflowUpdates([exitedRound], offers, shown, () => undefined, 1_000 + 60_000);
assert.equal(blockedWorkflowUpdates([exitedRound], offers, shown, () => undefined, 1_000 + 60_000, new Set(), resumable)[0].action, "Resume", "a confirmed exit seen later updates the card");
