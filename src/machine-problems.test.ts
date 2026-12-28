import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-workflow-host.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeMissing } from "../plugins/session-host/multiplexer.ts";
import { workflowActivityUpdates, type Block } from "../plugins/workflows/blocked-workflows.ts";
import type { Run } from "../plugins/workflows/workflow-run.ts";
import { machineProblemTracker, recoveryGraceMs } from "./machine-problems.ts";

const home = mkdtempSync(join(tmpdir(), "passe-machine-problems-"));
process.on("exit", () => rmSync(home, { recursive: true, force: true }));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "session-host");
const { adapterFor } = await import("./multiplexer-plugins.ts");
const { hostAddress, inspectHosts } = await import("./session-host.ts");

assert.ok(nodeMissing({ code: 127, stderr: "env: 'node': No such file or directory\nenv: use -[v]S to pass options in shebang lines\n" }));
assert.ok(nodeMissing({ status: 127, stderr: "env: node: No such file or directory\n" }));
assert.ok(!nodeMissing({ code: 127, stderr: "sh: 1: exec: passe-session-host: not found\n" }), "a missing host is not a missing Node");
assert.ok(!nodeMissing({ code: 1, stderr: "env: 'node': No such file or directory\n" }));

const addresses = Array.from({ length: 9 }, () => hostAddress(randomUUID(), "box"));
const host = adapterFor("session-host");
assert.ok(host.kind === "run");
const { inspectAsync } = host;
let broken = true;
host.inspectAsync = async () => broken
  ? { phase: "outcome-unknown", reason: "Node is missing on box.", machineProblem: "Node is missing on box." }
  : { phase: "ready", ready: true, pid: 1 };

try {
  let now = 1_000;
  const tracker = machineProblemTracker(() => now);
  const failing = await inspectHosts(addresses);
  assert.deepEqual(failing.problems, [{ machine: "box", detail: "Node is missing on box.", addresses }], "nine failed checks are one machine problem");
  const posted = tracker.read(failing.problems, failing.slow);
  assert.equal(posted.length, 1);
  assert.equal(posted[0]!.id, "machine-problem:box");
  assert.match(posted[0]!.detail!, /Node is missing on box\.\n.*PATH.*9 sessions/);
  assert.deepEqual(tracker.read(failing.problems, []), [], "the same problem is posted once");

  const missing = addresses.map((address, n): Run => ({
    version: 1, id: `r${n}`, name: "feature", round: join(home, `r${n}`), log: "", index: 0, completed: [], status: "blocked", why: "missing", orphaned: 1,
    phases: [{ name: "pr", agent: "claude", model: "opus", effort: "medium", instruction: "Open it." }],
    owner: { pid: 1, sessionId: `s${n}`, cwd: `/w${n}`, agent: "claude", address },
  }));
  const reported = new Map<string, Block>();
  const alerts = (runs = missing) => workflowActivityUpdates(runs, [], reported, new Map(), path => path, {}, {}, tracker.heldAddresses());
  assert.deepEqual(alerts(), [], "missing sessions on the failing machine are not reported one by one");
  const elsewhere: Run = { ...missing[0]!, id: "x", round: join(home, "x"), owner: { ...missing[0]!.owner!, address: hostAddress(randomUUID(), "other") } };
  assert.equal(alerts([...missing, elsewhere]).length, 1, "a missing session on another machine is still reported");
  const failed: Run = { ...missing[0]!, id: "y", round: join(home, "y"), why: "fetch failed", orphaned: undefined };
  assert.ok(alerts([...missing, failed]).some(update => update.detail?.includes("fetch failed")), "other workflow failures are still reported");
  reported.clear();

  assert.deepEqual(tracker.read([], [{ place: "box", unanswered: 9, ms: 5_000 }]), [], "a machine that stops answering has not recovered");
  broken = false;
  const working = await inspectHosts(addresses);
  assert.deepEqual(working.problems, []);
  assert.deepEqual(tracker.read(working.problems, working.slow), [{ id: "machine-problem:box", state: "attention", title: "", gone: true }]);
  assert.deepEqual(alerts(), [], "recovery gets time to reopen the sessions");
  now += recoveryGraceMs;
  assert.equal(alerts().length, missing.length, "sessions still missing after that are reported");
  console.log("ok   a guest without Node is one machine error, and its missing workflows wait for it");
} finally {
  Object.assign(host, { inspectAsync });
}
