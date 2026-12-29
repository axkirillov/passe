import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import { fixtureCatalog } from "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import ts from "typescript";
import { activityFadeMs, activityStore, type ActivityUpdate } from "./activity.ts";
import { configureModels } from "./models.ts";
import { roundReader } from "./round-reader.ts";
import { windowLifecycle } from "./window-lifecycle.ts";

const installedHost = join(homedir(), ".local/bin/passe-session-host");
if (!existsSync(installedHost) && !process.env.CI) {
  console.log("SKIP routing retry integration: install the session host first");
  process.exit(0);
}

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-routing-retry-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
process.env.PASSE_MULTIPLEXER = "session-host";
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "session-host");
const { installSessionPlugin } = await import("./fixture-session-plugins.ts");
installSessionPlugin("log");
installSessionPlugin("expo", { agent: "claude", spec: "claude-opus-5-5", effort: "medium", interactive: true });
const { acceptTask } = await import("./task.ts");
const { markUnrouted, readExpo, running, verdict } = await import("./expo.ts");
const { launchStillRunning } = await import("./first-launch.ts");
const { canRouteAgain, recordingCheckout } = await import("./retry-routing.ts");
const { inspectHost } = await import("./session-host.ts");
const { allRecords } = await import("./session-record.ts");

const launches = join(home, "launches");
const bin = join(home, ".local/bin");
mkdirSync(launches);
mkdirSync(bin, { recursive: true });
symlinkSync(installedHost, join(bin, "passe-session-host"));
writeFileSync(join(bin, "claude"), `#!${process.execPath}
const fs = require("node:fs");
process.on("SIGHUP", () => {});
const file = ${JSON.stringify(launches)} + "/" + process.pid;
fs.writeFileSync(file + ".tmp", JSON.stringify({ argv: process.argv.slice(2), round: process.env.PASSE_TASK_ROUND }));
fs.renameSync(file + ".tmp", file + ".json");
setInterval(() => {}, 1000);
`, { mode: 0o755 });

const worker = (name: string) => join(home, `${name}.cjs`);
for (const name of ["lifecycle-worker", "round-worker"]) buildSync({
  entryPoints: [fileURLToPath(new URL(`./${name}.ts`, import.meta.url))], outfile: worker(name),
  bundle: true, platform: "node", format: "cjs", target: "node22", logLevel: "silent",
});
const lifecycle = windowLifecycle(worker("lifecycle-worker"));
const rounds = roundReader(worker("round-worker"));

let now = Date.now();
const activity = activityStore(() => now);
const states: string[] = [];

function windowRouting() {
  const text = readFileSync(new URL("./main.ts", import.meta.url), "utf8");
  const source = ts.createSourceFile("main.ts", text, ts.ScriptTarget.Latest, true);
  const wanted = ["failUnroutedRounds", "postFailure", "postUnrouted", "routeAgain", "failedDetail"];
  const found: string[] = [];
  (function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && wanted.includes(node.name?.text ?? "")) found.push(node.getText(source));
    ts.forEachChild(node, visit);
  })(source);
  assert.equal(found.length, wanted.length, "the window still has every function this test drives");
  return runInNewContext(ts.transpileModule(`${found.join(";\n")};\n({ failUnroutedRounds, routeAgain })`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    unroutedReported: new Set(), routingAgain: new Set(), heldRounds: new Set(),
    post: (update: ActivityUpdate) => { states.push(update.state); activity.update(update); },
    lifecycle, canRouteAgain, verdict, launchStillRunning, allRecords, markUnrouted, join, readFileSync,
    holdRunningLaunch: () => assert.fail("no first session was launched"),
    stopExpo: () => assert.fail("a lost expo is not overdue"),
    endExpoLater: () => {}, refresh: () => {}, tilde: (path: string) => path, process,
  }) as { failUnroutedRounds(expos: unknown, current: () => boolean): void; routeAgain(dir: string): Promise<void> };
}

async function until(holds: () => boolean, what: string) {
  const deadline = Date.now() + 10_000;
  while (!holds()) {
    assert.ok(Date.now() < deadline, `timed out waiting until ${what}`);
    await delay(25);
  }
}

const started = () => readdirSync(launches).filter(name => name.endsWith(".json")).map(name => ({
  pid: Number.parseInt(name, 10), ...JSON.parse(readFileSync(join(launches, name), "utf8")) as { argv: string[]; round: string },
}));

function kill(pid: number | undefined) {
  if (pid) try { process.kill(pid, "SIGKILL"); } catch {}
}

const hostPid = (address: string) => (inspectHost(address) as ReturnType<typeof inspectHost> & { hostPid?: number }).hostPid;
const window = windowRouting();

try {
  configureModels(fixtureCatalog);
  const request = "PROJ-77 fix the lost feed";
  const accepted = acceptTask(request, "claude");
  assert.ok(accepted.ok, JSON.stringify(accepted));
  const { dir } = accepted;
  const observe = async () => {
    const { expos } = await rounds.read();
    window.failUnroutedRounds(expos, () => true);
    return expos;
  };

  assert.deepEqual(await lifecycle.start(accepted), { ok: true, dir });
  const before = readExpo(dir)!;
  assert.match(before.address!, /^session-host\/local\//);
  await until(() => started().length === 1, "the first expo runs");

  const checkoutError = "Could not find the default branch";
  await assert.rejects(recordingCheckout(dir, async () => { throw new Error(checkoutError); }), /default branch/);
  writeFileSync(join(dir, "handoff-failed"), checkoutError + "\n");

  const lostHost = hostPid(before.address!);
  assert.ok(lostHost && lostHost !== before.pid);
  kill(lostHost);
  await until(() => !running(lostHost), "the host is gone");
  assert.equal(inspectHost(before.address!).phase, "outcome-unknown", "the lost host never recorded an exit");
  assert.ok(running(before.pid), "the agent outlives its host");
  await observe();
  assert.deepEqual(activity.recent(), [], "an expo whose agent still runs has not failed");
  assert.ok(!existsSync(join(dir, "failed.md")));

  kill(before.pid);
  await until(() => !running(before.pid), "the agent is gone");
  assert.equal(inspectHost(before.address!).phase, "outcome-unknown");
  await observe();
  const [failure] = activity.live();
  assert.equal(failure?.id, `failed:${dir}`);
  assert.equal(failure.state, "attention");
  assert.equal(failure.action, "Retry");
  assert.match(failure.detail!, /Could not find the default branch/);

  await Promise.all([window.routeAgain(dir), window.routeAgain(dir)]);
  assert.deepEqual(states, ["attention", "running", "success"], "Retry accepts the exit that observation reported");
  assert.deepEqual(activity.live().map(({ id, state, action }) => ({ id, state, action })), [{ id: failure.id, state: "success", action: undefined }]);
  now += activityFadeMs;
  assert.deepEqual(activity.live(), [], "the failure leaves Activity");

  const after = readExpo(dir)!;
  assert.notEqual(after.sessionId, before.sessionId);
  assert.notEqual(after.address, before.address);
  assert.ok(!existsSync(join(dir, "failed.md")) && !existsSync(join(dir, "handoff-failed")));
  assert.equal(JSON.parse(readFileSync(join(dir, "retried", "expo.json"), "utf8")).sessionId, before.sessionId);

  assert.equal((await lifecycle.retryRouting(dir)).ok, false, "another Retry starts nothing");
  const expos = await observe();
  assert.deepEqual(expos.map(expo => [expo.dir, expo.sessionId, expo.address]), [[dir, after.sessionId, after.address]]);
  assert.equal(states.length, 3, "observing the new expo reports nothing");

  await until(() => started().length === 2, "the new expo runs");
  const live = started().filter(({ pid }) => running(pid));
  assert.deepEqual(live.map(({ pid, round }) => ({ pid, round })), [{ pid: after.pid, round: dir }]);
  assert.ok(live[0]!.argv.some(arg => arg.includes(request)), "the new expo has the original request");
  assert.equal(allRecords().length, 2, "Retry launched one expo");
} finally {
  lifecycle.stop();
  rounds.stop();
  for (const { run } of allRecords()) if (run.pane) kill(hostPid(run.pane));
  for (const { pid } of started()) kill(pid);
  rmSync(home, { recursive: true, force: true });
}
console.log("ok   Retry replaces a lost local expo once and clears its failure from Activity");
