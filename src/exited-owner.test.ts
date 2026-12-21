import "./fixture-workflow-host.ts";
import assert from "node:assert/strict";
import { exitConfirmed } from "./exited-owner.ts";
import { exitedOwner } from "../plugins/workflows/inventory.ts";
import type { SessionRecord } from "./session-record.ts";
import type { Run } from "../plugins/workflows/workflow-run.ts";

const boot = { machineId: "m", bootId: "b1" };
const pane = "session-host/machine/box/one";
const record = (id: string, patch: Partial<SessionRecord> = {}, run: Partial<SessionRecord["run"]> = {}): SessionRecord => ({
  version: 1, id, origin: "launched", agent: "codex", harnessId: "h", state: "ended", since: 2, reason: "readiness reported · exited (code 1, signal none)",
  leaving: null, runs: 1, ...patch,
  run: { worktree: "/w", machine: "box", pane, startedAt: 1, guestBoot: boot,
    hostExit: { phase: "ended", ready: true, exitCode: 1, signal: null, guestBoot: boot }, ...run },
});
const owned = (patch: Partial<Run> = {}): Run => ({
  version: 1, id: "r", name: "feature", round: "/r", log: "", index: 0, completed: [], status: "blocked", orphaned: 5,
  phases: [{ name: "implement", agent: "codex", model: "gpt", effort: "medium", instruction: "Do it." }],
  owner: { pid: 1, sessionId: "h", cwd: "/w", agent: "codex", address: pane }, ...patch,
});

assert.equal(exitConfirmed(record("20261218-092721-aaaa")), true, "a ready run that exited with a code is confirmed");
assert.equal(exitConfirmed(record("20261218-092721-aaaa", {}, { hostExit: { phase: "ended", ready: true, exitCode: 0, signal: null, guestBoot: boot } })), true, "exit code 0 is confirmed too");
assert.equal(exitConfirmed(record("20261218-092721-aaaa", {}, { hostExit: { phase: "ended", ready: true, signal: 9, guestBoot: boot } })), true, "a signal is confirmed");
assert.equal(exitConfirmed(record("20261218-092721-aaaa", { state: "lost" })), false, "a lost run is guest recovery's case");
assert.equal(exitConfirmed(record("20261218-092721-aaaa", { dismissed: 3 })), false, "a resumed run is not offered again");
assert.equal(exitConfirmed(record("20261218-092721-aaaa", { handedToHarness: "next" })), false, "a handoff is not an exit");
assert.equal(exitConfirmed(record("20261218-092721-aaaa", {}, { expectedExit: true })), false, "an expected exit is not offered");
assert.equal(exitConfirmed(record("20261218-092721-aaaa", {}, { hostExit: { phase: "ended", guestBoot: boot } })), false, "an exit without a code or signal is not confirmed");
assert.equal(exitConfirmed(record("20261218-092721-aaaa", {}, { hostExit: { phase: "ended", ready: true, exitCode: 1, guestBoot: { ...boot, bootId: "b2" } } })), false, "a different boot is not the same guest");
assert.equal(exitConfirmed(record("20261218-092721-aaaa", {}, { hostExit: { phase: "outcome-unknown" } })), false, "an unanswered host is not an exit");

const exited = record("20261218-092721-aaaa");
assert.equal(exitedOwner(owned(), [exited])?.id, exited.id, "the owner's last run exited");
assert.equal(exitedOwner(owned({ orphaned: undefined }), [exited]), undefined, "only a workflow missing its session is resumed");
assert.equal(exitedOwner(owned({ status: "running" }), [exited]), undefined);
assert.equal(exitedOwner(owned({ owner: { pid: 1, sessionId: "other", cwd: "/w", agent: "codex", address: pane } }), [exited]), undefined, "another conversation is not the owner");
assert.equal(exitedOwner(owned(), [exited, record("20261218-092800-bbbb", { state: "live" }, { startedAt: 9, hostExit: undefined })]), undefined, "a later run in the worktree blocks Resume");
assert.equal(exitedOwner(owned({ retiring: { pid: 1, sessionId: "h", cwd: "/w", agent: "codex" } }), [exited]), undefined, "a retiring source needs review");
