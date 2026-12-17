import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { claudeReport, writeReport } from "./session-report.mjs";

const hook = join(dirname(fileURLToPath(import.meta.url)), "session-report.mjs");
const read = (dir) => JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));

test("a session start reports the harness id, pid, transcript and cwd", () => {
  const report = claudeReport(
    { hook_event_name: "SessionStart", session_id: "h-1", transcript_path: "/t/h-1.jsonl", cwd: "/w", source: "startup" },
    { CLAUDE_PID: "4242" },
  );
  assert.deepEqual(report, { pid: 4242, harnessId: "h-1", transcript: "/t/h-1.jsonl", cwd: "/w", event: "SessionStart", source: "startup", ended: false });
});

test("a session end says it ended and why", () => {
  const report = claudeReport({ hook_event_name: "SessionEnd", session_id: "h-1", reason: "prompt_input_exit" }, { CLAUDE_PID: "4242" });
  assert.equal(report.ended, true);
  assert.equal(report.reason, "prompt_input_exit");
});

test("a report replaces one from the same harness id or the same pid, and no other", () => {
  const dir = mkdtempSync(join(tmpdir(), "passe-report-"));
  assert.equal(writeReport(dir, { pid: 1, harnessId: "a" }, 10), true);
  assert.equal(writeReport(dir, { pid: 2, harnessId: "a" }, 11), true, "a resumed run keeps the harness id");
  assert.equal(writeReport(dir, { pid: 2, harnessId: "b" }, 12), true, "a cleared conversation keeps the pid");
  assert.equal(writeReport(dir, { pid: 3, harnessId: "c" }, 13), false, "a nested claude -p does not overwrite the session's report");
  assert.deepEqual(read(dir), { pid: 2, harnessId: "b", at: 12 });
});

test("without a folder nothing is written", () => {
  assert.equal(writeReport(undefined, { pid: 1 }), false);
});

test("the hook writes the report into PASSE_SESSION_DIR and stays silent", () => {
  const dir = mkdtempSync(join(tmpdir(), "passe-report-"));
  const out = execFileSync("node", [hook], {
    input: JSON.stringify({ hook_event_name: "SessionStart", session_id: "h-9", cwd: "/w" }),
    env: { ...process.env, PASSE_SESSION_DIR: dir, CLAUDE_PID: "77" },
    encoding: "utf8",
  });
  assert.equal(out, "");
  const report = read(dir);
  assert.equal(report.harnessId, "h-9");
  assert.equal(report.pid, 77);
});

test("the hook does nothing outside a session passe launched", () => {
  const dir = mkdtempSync(join(tmpdir(), "passe-report-"));
  const env = { ...process.env };
  delete env.PASSE_SESSION_DIR;
  execFileSync("node", [hook], { input: "{}", env });
  assert.throws(() => read(dir));
});
