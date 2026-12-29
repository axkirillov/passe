import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-workflow-host.ts";
import { fixtureCatalog } from "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configureModels } from "./models.ts";

const home = mkdtempSync(join(tmpdir(), "passe-retry-routing-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux", "session-host");
const { installSessionPlugin } = await import("./fixture-session-plugins.ts");
installSessionPlugin("log");
installSessionPlugin("expo");
const { acceptTask, runTask } = await import("./task.ts");
const { markUnrouted, readExpo } = await import("./expo.ts");
const { NoRoom } = await import("./checkout-room.ts");
const { canRouteAgain, recordingCheckout, retryRouting } = await import("./retry-routing.ts");
const { workflowsDir } = await import("./paths.ts");
const { plantWorkflows } = await import("./fixture-workflows.ts");
const { read: readRun } = await import("../plugins/workflows/workflow-run.ts");

try {
  configureModels(fixtureCatalog);
  const settings = join(home, "task", "plugins", "expo", "plugin.json");
  mkdirSync(join(settings, ".."), { recursive: true });
  writeFileSync(settings, JSON.stringify({ interactive: false }));
  mkdirSync(workflowsDir(), { recursive: true });
  plantWorkflows(workflowsDir());

  const deadPid = 2 ** 30;
  const start = (task: Parameters<typeof runTask>[0]) => runTask(task, () => ({ pid: deadPid }), undefined, () => []);
  const enough = () => {};
  const full = () => { throw new NoRoom("still full", "/w/app/one", "/r/app"); };

  const { adapterFor } = await import("./multiplexer-plugins.ts");
  const host = adapterFor("session-host");
  assert.ok(host.kind === "run");
  host.stop = () => false;
  host.inspect = () => ({ phase: "outcome-unknown" });

  for (const selected of ["pi", { workflow: "feature" }]) {
    const accepted = acceptTask("PROJ-77 fix the feed", selected);
    if (!accepted.ok) throw new Error(accepted.why);
    const { dir } = accepted;
    const has = (name: string) => existsSync(join(dir, name));
    assert.equal(start(accepted).ok, true);
    const before = readExpo(dir)!;
    assert.equal(canRouteAgain(dir), false, "a round that has not failed is left alone");

    await assert.rejects(recordingCheckout(dir, async () => full()), /still full/);
    writeFileSync(join(dir, "handoff-failed"), "still full\n");
    markUnrouted(dir, "failed");
    assert.equal(canRouteAgain(dir), true);

    const asked: string[][] = [];
    const refused = retryRouting(dir, start, (at, repo) => { asked.push([at, repo]); full(); });
    assert.deepEqual(refused, { ok: false, why: "still full", dir });
    assert.deepEqual(asked, [["/w/app/one", "/r/app"]]);
    assert.ok(has("failed.md") && has("expo.json") && !has("retried"), "without room the failed round is unchanged");

    if (selected === "pi") {
      const address = "session-host/local/00000000-0000-4000-8000-000000000001";
      const save = (pid: number) => writeFileSync(join(dir, "expo.json"), JSON.stringify({ ...before, address, pid }));
      save(process.pid);
      assert.equal(retryRouting(dir, start, enough).ok, false);
      assert.ok(has("failed.md") && !has("retried"));
      save(deadPid);
    }
    assert.deepEqual(retryRouting(dir, start, enough), { ok: true, dir }, "the same round is routed again");
    const after = readExpo(dir)!;
    assert.notEqual(after.sessionId, before.sessionId);
    assert.ok(!has("failed.md") && !has("handoff-failed") && !has("no-room"));
    assert.match(readFileSync(join(dir, "retried", "failed.md"), "utf8"), /still full/);
    if (typeof selected === "object") {
      assert.equal(readRun(dir)!.status, "routing");
      assert.equal(readRun(dir)!.owner?.sessionId, after.sessionId, "the workflow belongs to the new expo");
    }
    assert.equal(retryRouting(dir, start, enough).ok, false, "a second click starts nothing");

    await recordingCheckout(dir, async () => "/w/app/one");
    markUnrouted(dir, "exited");
    assert.equal(canRouteAgain(dir), false, "a round that already has a worktree is not routed again");
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}
console.log("ok   an unrouted round can be routed again once there is room");
