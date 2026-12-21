import assert from "node:assert/strict";
import type { Line, Session } from "./line.ts";
import { runLineButton } from "./line-buttons.ts";
import { line as installedLine } from "../plugins/line/index.ts";
import type { Result } from "./lifecycle.ts";

function row(name: string, extra: Partial<Session> = {}): Session {
  return { name, sessionId: name, worktree: name, agent: "pi", pid: 1, cwd: `/w/${name}`, bucket: "working", status: "busy", steps: [], first: false, tooFull: false, detail: "mid-turn", ...extra };
}
const sessions = [row("feature"), row("triage", { workflow: { name: "triage", status: "running", phase: "triage" } }), row("idle", { bucket: "idle" }), row("relay", { bucket: "needsYou", request: { onScreen: true } }), row("already", { closing: true }), row("moved"), row("replaced"), row("shared"), row("other", { cwd: "/w/shared" })];
let live = sessions;
const asked: string[] = [];
await runLineButton({ group: "working", label: "Sample", async run(rows) {
  live = sessions.map(s => s.worktree === "moved" ? { ...s, bucket: "idle" } : s.worktree === "replaced" ? { ...s, pid: 2 } : s);
  assert.deepEqual(rows.map(r => r.worktree), ["feature", "triage", "already", "moved", "replaced", "shared", "other"]);
  const results = await Promise.all(rows.map(r => r.park()));
  assert.deepEqual(results.map(r => r.ok), [true, true, false, false, false, false, false]);
  return { ok: true, note: "done" };
} }, async () => ({ sessions: live, gone: [], parked: [], scheduled: [], scannedAt: 0 }) as Line, line => installedLine.groups(line), async (s): Promise<Result> => { asked.push(s.worktree); return { ok: true, note: "requested" }; });
assert.deepEqual(asked, ["feature", "triage"]);
