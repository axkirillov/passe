import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import { fixtureCatalog } from "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Session } from "./line.ts";
import type { OpenRequest, Opened } from "./lifecycle.ts";
import { configureModels } from "./models.ts";

const home = mkdtempSync(join(tmpdir(), "passe-start-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
const { startTask, taskStartOf } = await import("./start-task.ts");
const { roundIdOf } = await import("./paths.ts");
const { claimed } = await import("./log.ts");

const repo = join(home, "scratch");
const root = join(home, "worktrees");
mkdirSync(repo);
mkdirSync(root);
const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "ignore" });
git("init", "-q", "-b", "main");
git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "start");

try {
  const request = "Fix passe error: Cleanup failed\n\n3 files are modified\n";
  assert.deepEqual(taskStartOf({ request, worktree: "fix-cleanup", repo: "~/r", model: "wizard" }), { request, worktree: "fix-cleanup", repo: join(homedir(), "r"), model: "wizard" });
  assert.equal(taskStartOf({ request, worktree: "fix-cleanup" }), "startTask needs a repo, an absolute path or one starting with ~/.");
  for (const worktree of ["fix_ui", "fix.ui", "a--b", "a".repeat(81)]) {
    assert.match(taskStartOf({ request, worktree, repo }) as string, /worktree name/);
  }
  assert.equal(taskStartOf(null), "startTask needs an object.");
  assert.equal(taskStartOf({ request: " ", worktree: "w" }), "startTask needs a request.");
  assert.match(taskStartOf({ request, worktree: "Fix Cleanup" }) as string, /worktree name/);
  assert.match(taskStartOf({ request, worktree: "../escape" }) as string, /worktree name/);
  assert.match(taskStartOf({ request, worktree: "w", repo: "relative/repo" }) as string, /absolute path/);
  assert.match(taskStartOf({ request, worktree: "w", repo, model: "" }) as string, /model/);
  assert.equal(taskStartOf({ request, worktree: "w", agent: "pi" }), "startTask does not take agent.");
  assert.equal(taskStartOf({ request, worktree: "w", intake: "task-window" }), "startTask does not take intake.");
  console.log("ok startTask checks what a plugin hands it");

  const launches: OpenRequest[] = [];
  const open = async (asked: OpenRequest): Promise<Opened> => {
    launches.push(asked);
    return { ok: true, reused: false, session: { pid: 7, sessionId: "plugin", address: "fix:@1.%1", agent: asked.agent, cwd: asked.cwd } as Session };
  };
  const done = await startTask({ request, worktree: "fix-cleanup", repo }, { root, open });
  if (!done.ok) throw new Error(done.why);
  assert.equal(JSON.parse(readFileSync(join(done.dir, "meta.json"), "utf8")).intake, "plugin");
  assert.equal(launches.length, 1);
  const [launch] = launches;
  assert.equal(launch.agent, "claude");
  assert.deepEqual(launch.flags, ["--model", "claude-opus-5-5", "--effort", "medium"], "with no model, the default Claude model");
  assert.equal(launch.cwd, done.worktree);
  assert.equal(done.worktree, join(root, "scratch", "fix-cleanup"));
  assert.equal(execFileSync("git", ["-C", done.worktree, "branch", "--show-current"], { encoding: "utf8" }).trim(), "feat/fix-cleanup");
  assert.match(launch.message!, new RegExp(`^Read ${join(home, "task", "tasks")}/[^ ]+/request\\.md first; it is the task\\.`));
  assert.match(launch.message!, /Your log is/);
  assert.equal(launch.log, join(home, "task", "tasks", roundIdOf(done.dir), "log"));
  assert.equal(readFileSync(join(done.dir, "worktree"), "utf8"), done.worktree + "\n");
  assert.equal(readFileSync(join(done.dir, "session"), "utf8"), "fix\n");
  assert.equal(claimed(done.worktree), roundIdOf(done.dir));
  assert.equal(done.task, roundIdOf(done.dir), "the ledger keys the session by this task");
  assert.equal(done.pane, "fix:@1.%1");
  assert.equal(readFileSync(join(done.dir, "accepted.md"), "utf8"), request);

  const again = await startTask({ request, worktree: "fix-cleanup", repo }, { root, open });
  if (!again.ok) throw new Error(again.why);
  assert.equal(again.worktree, join(root, "scratch", "fix-cleanup-2"), "a taken worktree name gets a number");
  launches.pop();
  console.log("ok a plugin's task becomes a worktree with a session on it, its task and log claimed");

  configureModels({ ...fixtureCatalog, aliases: { wizard: { model: "sol", effort: "xhigh" } } });
  const aliased = await startTask({ request, worktree: "aliased", repo, model: "wizard" }, { root, open });
  if (!aliased.ok) throw new Error(aliased.why);
  const aliasLaunch = launches.pop()!;
  assert.equal(aliasLaunch.agent, "pi");
  assert.deepEqual(aliasLaunch.flags, ["--model", "openai-codex/gpt-6.2-sol", "--thinking", "xhigh"]);
  const aliasMeta = JSON.parse(readFileSync(join(aliased.dir, "meta.json"), "utf8"));
  assert.equal(aliasMeta.agent, "pi");
  assert.equal(aliasMeta.model, "openai-codex/gpt-6.2-sol");
  assert.equal(aliasMeta.effort, "xhigh");

  const byModel = await startTask({ request, worktree: "by-model", repo, model: "sol" }, { root, open });
  if (!byModel.ok) throw new Error(byModel.why);
  const modelLaunch = launches.pop()!;
  assert.equal(modelLaunch.agent, "pi");
  assert.deepEqual(modelLaunch.flags, ["--model", "openai-codex/gpt-6.2-sol", "--thinking", "medium"]);

  const unknown = await startTask({ request, worktree: "unknown", repo, model: "nonesuch" }, { root, open });
  assert.equal(unknown.ok, false);
  assert.equal(launches.length, 1);
  console.log("ok a plugin picks the model by alias or by name");

  configureModels(null);
  const uncataloged = await startTask({ request, worktree: "uncataloged", repo }, { root, open });
  assert.deepEqual(uncataloged, { ok: false, why: "Passe has no model catalog." });
  configureModels(fixtureCatalog);

  const refused = await startTask({ request, worktree: "refused", repo }, { root, open: async () => ({ ok: false, why: "no tmux" }) });
  assert.deepEqual(refused, { ok: false, why: "no tmux" });

  const invalid = await startTask({ request, worktree: "Bad Name" }, { root, open });
  assert.equal(invalid.ok, false);

  const rehearsed = await startTask({ request, worktree: "rehearsed", repo: join(home, "nowhere") }, { root });
  assert.deepEqual(rehearsed, { ok: false, why: "a round with a private RELAY_QUEUE_DIR does not start a real session." });

  const missing = await startTask({ request, worktree: "missing", repo: join(home, "nowhere") }, { root, open });
  assert.equal(missing.ok, false);
  assert.equal(launches.length, 1);
  assert.ok(existsSync(join(home, "task", "tasks")));
  console.log("ok a session that cannot start says why");
} finally {
  configureModels(fixtureCatalog);
  rmSync(home, { recursive: true, force: true });
}
