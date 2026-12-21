import assert from "node:assert/strict";
import { hostPhaseDetail } from "../../src/host-state.ts";
import { runnerExitDetail } from "./multiplexer.ts";

assert.equal(
  hostPhaseDetail({ phase: "launch-error", reason: "Launch interrupted before the worker started", launch: { stage: "worker-spawned", exitCode: 1 } }),
  "launch failed: Launch interrupted before the worker started (last launch stage worker-spawned, worker exit code 1)",
);
assert.equal(
  hostPhaseDetail({ phase: "launch-error", reason: "Worker did not start", launch: { stage: "run-reserved", error: "EAGAIN" } }),
  "launch failed: Worker did not start (last launch stage run-reserved, worker spawn error EAGAIN)",
);
assert.equal(
  hostPhaseDetail({ phase: "outcome-unknown", launch: { stage: "spec-read", signal: "SIGKILL" } }),
  "outcome-unknown: no confirmed exit (last launch stage spec-read, worker signal SIGKILL)",
);
assert.equal(
  hostPhaseDetail({ phase: "launch-error", reason: "x", launch: { stage: "PROMPT=secret", signal: "kill me", error: "spawn /home/me ENOENT", exitCode: 1.5 } }),
  "launch failed: x",
);

assert.equal(runnerExitDetail(Object.assign(new Error("Command failed\nraw stderr"), { status: 1, signal: null, stderr: "secret" })), " (runner exit status 1)");
assert.equal(runnerExitDetail(Object.assign(new Error("spawnSync orb ETIMEDOUT"), { code: "ETIMEDOUT", status: null, signal: "SIGKILL" })), " (runner stopped by SIGKILL after the timeout)");
assert.equal(runnerExitDetail(Object.assign(new Error("x"), { status: null, signal: "SIGTERM" })), " (runner stopped by SIGTERM)");
assert.equal(runnerExitDetail(new SyntaxError("Unexpected token")), " (the runner's reply was not readable)");
assert.equal(runnerExitDetail(Object.assign(new Error("x"), { code: "spawn orb ENOENT", status: "1; rm" })), "");
