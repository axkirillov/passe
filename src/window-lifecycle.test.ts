import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { buildSync } from "esbuild";
import { fixtureCatalog } from "./fixture-catalog.ts";
import { installPlacesFixture, placesUnder } from "./fixture-machines.ts";
import { configureModels } from "./models.ts";
import { windowLifecycle, type LifecycleTiming } from "./window-lifecycle.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-window-launch-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "expo");
process.env.PASSE_MULTIPLEXER = "probe";
installPlacesFixture(join(home, "task"), home);
const { acceptTask } = await import("./task.ts");
const { recordLaunch } = await import("./launch-record.ts");
const { readExpo } = await import("./expo.ts");
const { pluginsDir } = await import("./plugins.ts");
const bundle = join(home, "lifecycle-worker.cjs");
const completed: LifecycleTiming[] = [];
const jobs = windowLifecycle(bundle, undefined, reading => completed.push(reading));
try {
  configureModels(fixtureCatalog);
  const places = placesUnder(home);
  const repo = join(places.repos, "fixture");
  mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("-c", "user.name=fixture", "-c", "user.email=fixture@example.org", "commit", "--allow-empty", "-m", "seed");
  const cwd = join(places.worktrees, "fixture", "occupied");
  git("worktree", "add", "--detach", cwd);
  const entered = join(home, "entered"), release = join(home, "release");
  const plugin = join(pluginsDir(), "probe");
  mkdirSync(plugin, { recursive: true });
  writeFileSync(join(plugin, "index.ts"), "");
  writeFileSync(join(plugin, "package.json"), '{"type":"module"}');
  writeFileSync(join(plugin, "multiplexer.ts"), `
    import { existsSync, writeFileSync } from "node:fs";
    import { threadId } from "node:worker_threads";
    const ready = () => ({ phase: "ready", ready: true, pid: process.pid });
    export const multiplexerPlugin = { id: "probe", version: 1, create: () => ({
      kind: "run", allocate: () => "probe/expo", inspect: ready, stop: () => false, attach() {},
      launch() {
        writeFileSync(${JSON.stringify(entered)}, String(threadId));
        const end = Date.now() + 5000;
        while (!existsSync(${JSON.stringify(release)})) {
          if (Date.now() > end) throw new Error("window could not answer during launch");
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
        }
        return ready();
      },
    }) };`);
  buildSync({ entryPoints: ["src/lifecycle-worker.ts"], outfile: bundle, bundle: true, platform: "node", format: "cjs", target: "node22", logLevel: "silent" });
  const task = acceptTask("Keep the window responsive", "claude");
  assert.ok(task.ok);
  const started = jobs.start(task);
  const deadline = Date.now() + 10000;
  while (!existsSync(entered) && Date.now() < deadline) await delay(10);
  assert.ok(existsSync(entered), "the worker reached the blocking launch");
  assert.ok(Number(readFileSync(entered, "utf8")) > 0);
  writeFileSync(release, "");
  assert.deepEqual(await started, { ok: true, dir: task.dir });
  assert.equal(readExpo(task.dir)?.address, "probe/expo");
  assert.ok(recordLaunch({ agent: "claude", cwd, harnessId: "existing", address: "probe/existing" }));
  const existing = await jobs.open({ cwd, agent: "claude" });
  assert.ok(existing.ok, JSON.stringify(existing));
  assert.equal(existing.reused, true);
  assert.equal(existing.session.sessionId, "existing");
  const different = await jobs.open({ cwd, agent: "pi" });
  assert.ok(!different.ok && different.why.includes("different live session"));
  const malformed = await jobs.startTask({ request: "Fix it" });
  assert.ok(!malformed.ok && malformed.why.includes("worktree name"));
  const rehearsed = await jobs.startTask({ request: "Fix passe error: probe", worktree: "fix-probe", repo });
  assert.deepEqual(rehearsed, { ok: false, why: "a round with a private RELAY_QUEUE_DIR does not start a real session." });
  assert.deepEqual(completed.map(r => [r.action, r.outcome]), [["start", "ok"], ["open", "ok"], ["open", "refused"], ["startTask", "refused"]]);
} finally { jobs.stop(); rmSync(home, { recursive: true, force: true }); }
console.log("ok   a blocking task launch leaves the input thread free, and a wake still checks the exact live session");
console.log("ok   a plugin's startTask is checked on the input thread and runs in the lifecycle worker");
