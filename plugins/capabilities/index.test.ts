import "../../src/fixture-profiles.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PluginCliApi, PluginSession, RestartAsk, Result } from "../../src/plugin-api.ts";

const root = mkdtempSync(join(tmpdir(), "passe-capabilities-"));
process.env.RELAY_QUEUE_DIR = join(root, "queue");
const taskHome = join(root, "task");
const settings = {
  capabilities: {
    artifact: { label: "Artifacts", harness: "claude", says: "Publish a page.", without: { settings: { enableArtifact: false, permissions: { deny: ["Artifact"] } } } },
    browser: { label: "Browser", harness: "claude", with: { flags: ["--browser"], settings: { browser: true } } },
  },
};
const paths = ["claude", "pi", "tmux"].map(name => fileURLToPath(new URL(`../${name}`, import.meta.url)));
const own = fileURLToPath(new URL(".", import.meta.url));
mkdirSync(taskHome, { recursive: true });
writeFileSync(join(taskHome, "init.ts"), `export default function (passe) {
  for (const path of ${JSON.stringify(paths)}) passe.use(path);
  passe.use(${JSON.stringify(own)}, ${JSON.stringify(settings)});
}\n`);

const { agentSpec } = await import("../../src/agent-launch.ts");
const { launchAdditions } = await import("../../src/launch-hooks.ts");
const { checkPlugin } = await import("../../src/plugin-check.ts");
const { cliCommandIn, loadPlugins } = await import("../../src/plugins.ts");
const { configure } = await import("./index.ts");
const { granted } = await import("./granted.ts");

const task = "20261223-142128-a-task";
const session: PluginSession = { agent: "claude", pid: 1, sessionId: "s-1", taskId: task, cwd: root, name: "w", worktree: "w", status: "busy" };
const asked: RestartAsk[] = [];
let answer: Result = { ok: true, note: "this session restarts with Artifacts in a moment." };
const api = (caller: PluginSession = session): PluginCliApi => ({
  taskHome, caller: () => caller, ask: async () => 1,
  restart: one => { asked.push(one); return answer; },
});
const { cli } = configure(settings);
const settingsOf = (argv: readonly string[]) => JSON.parse(argv[argv.lastIndexOf("--settings") + 1]!);

try {
  const agent = join(root, "agent");
  mkdirSync(agent);
  writeFileSync(join(agent, "session-settings.json"), JSON.stringify({ permissions: { deny: ["Agent"], denyInsteadOfPrompting: true } }));
  const launch = (resume?: string) => agentSpec({ agent: "claude", cwd: root, task, resume }, { agent }, () => "sid").argv;

  assert.deepEqual(settingsOf(launch()), { permissions: { deny: ["Agent", "Artifact"], denyInsteadOfPrompting: true }, enableArtifact: false });
  assert.equal(launch().filter(word => word === "--settings").length, 1, "Claude reads only the last --settings");
  console.log("ok   a task without the capability gets its without entry, merged into passe's own settings");

  answer = { ok: false, why: "a park is already under way" };
  assert.throws(() => cli.run(["--with", "artifact"], api()), /already under way/);
  assert.deepEqual(granted(taskHome, task), []);
  assert.equal(existsSync(join(taskHome, "tasks", task, "capabilities.json")), false);
  console.log("ok   a refused restart leaves the task without the capability");

  answer = { ok: true, note: "this session restarts with Artifacts in a moment." };
  assert.equal(await cli.run(["--with", "artifact"], api()), 0);
  assert.equal(asked.at(-1)!.label, "Artifacts");
  assert.match(asked.at(-1)!.message, /restarted this session with Artifacts/);
  assert.deepEqual(granted(taskHome, task), ["artifact"]);
  assert.deepEqual(launch("s-1"), ["claude", "--resume", "s-1", "--plugin-dir", agent, "--settings", join(agent, "session-settings.json")]);
  const elsewhere = agentSpec({ agent: "claude", cwd: root, task: "20261223-150000-other", resume: "s-2" }, { agent }).argv;
  assert.equal(settingsOf(elsewhere).enableArtifact, false);
  console.log("ok   once granted, later launches of that task alone leave the without entry out");

  const before = asked.length;
  assert.equal(await cli.run(["--with=artifact"], api()), 0);
  assert.equal(asked.length, before, "asking again restarts nothing");
  assert.equal(await cli.run(["--with", "artifact"], api({ ...session, startedAt: Date.now() + 60_000 })), 0);
  assert.equal(asked.length, before, "a session started since the grant already has it");
  const older = api({ ...session, startedAt: 1 });
  assert.equal(await cli.run(["--with", "artifact"], older), 0);
  assert.equal(asked.length, before + 1, "a session older than the grant restarts again");
  answer = { ok: false, why: "a park is already under way" };
  assert.throws(() => cli.run(["--with", "artifact"], older), /already under way/);
  assert.deepEqual(granted(taskHome, task), ["artifact"], "a refused retry keeps the grant");
  answer = { ok: true, note: "this session restarts in a moment." };
  assert.equal(await cli.run(["--with", "browser"], api()), 0);
  assert.deepEqual(granted(taskHome, task), ["artifact", "browser"]);
  assert.deepEqual(launchAdditions({ harness: "claude", cwd: root, task, resumed: true }), { flags: ["--browser"], settings: [{ browser: true }] });
  assert.deepEqual(launchAdditions({ harness: "pi", cwd: root, task, resumed: true }), { flags: [], settings: [] }, "another harness gets nothing");
  console.log("ok   capabilities add up, and apply only to their harness");

  assert.throws(() => cli.run(["--with", "nonesuch"], api()), /no capability is named nonesuch/);
  assert.throws(() => cli.run(["--with"], api()), /usage/);
  assert.throws(() => cli.run(["--with", "artifact"], api({ ...session, agent: "pi" })), /for claude sessions/);
  assert.throws(() => cli.run(["--with", "artifact"], api({ ...session, taskId: undefined })), /no task/);
  assert.throws(() => cli.run(["--with", "artifact"], { ...api(), restart: undefined }), /update passe/);
  const loaded = await loadPlugins(join(taskHome, "plugins"), undefined, join(taskHome, "init.ts"));
  assert.deepEqual(loaded.problems, []);
  const found = cliCommandIn(loaded, "restart");
  assert.ok(found.ok && await found.cli.run([], api()) === 0);
  console.log("ok   init.ts settings reach the command, and wrong requests are refused");

  const report = await checkPlugin(own);
  assert.equal(report.clean, true, JSON.stringify(report.findings));
  assert.ok(report.findings.some(one => one.what === "launch.ts" && one.ok));
  console.log("ok   the shipped plugin passes the plugin check");
} finally {
  rmSync(root, { recursive: true, force: true });
}
