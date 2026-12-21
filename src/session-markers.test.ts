import "./fixture-session-home.ts";
import "./fixture-harness-host.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { sessionMarkers, unsettingSessionMarkers, withoutSessionMarkers } from "./session-markers.ts";
import { harnessPlugin } from "../plugins/claude/harness.ts";
import { launchCommand } from "./lifecycle.ts";

const inherited = Object.fromEntries(sessionMarkers.map((name) => [name, "parent"]));
const kept = { PATH: "/bin", CLAUDE_CONFIG_DIR: "/config", CLAUDE_CODE_SUBAGENT_MODEL: "sonnet" };

assert.deepEqual(withoutSessionMarkers({ ...inherited, ...kept }), kept);
assert.deepEqual(harnessPlugin.env!({ ...inherited, ...kept }), kept);
console.log("ok   a parent session's markers are dropped from a child's environment, and the user's own settings stay");

const launched = launchCommand({ cwd: "/tmp", agent: "claude", log: "/tmp/log" });
for (const name of ["CLAUDE_CODE_CHILD_SESSION", "CLAUDECODE", "CLAUDE_PID"]) assert.ok(launched.includes(`'-u' '${name}'`), name);
assert.ok(launched.startsWith("'exec' 'env' "));
assert.ok(!launched.includes("/tmp/log"));
assert.deepEqual(unsettingSessionMarkers(["x"]).slice(-1), ["x"]);
console.log("ok   an agent pane unsets the markers tmux would hand it from a Claude-started server");
