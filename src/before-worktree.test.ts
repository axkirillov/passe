import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureCatalog } from "./fixture-catalog.ts";
import { installMachineFixture, machineFolders, placesUnder } from "./fixture-machines.ts";
import { harnesses, harnessFor, harnessProfiles } from "./harness-plugins.ts";
import { configureModels } from "./models.ts";
import { roundDir, taskHome } from "./paths.ts";
import { runSessionCli } from "./session-cli.ts";
import { createRoutedWorktree, git, worktreesRoot } from "./worktree.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-before-worktree-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");
try {
  const guest = join(home, "guest");
  const repos = join(home, "development", "repos");
  writeFileSync(installMachineFixture(taskHome()), JSON.stringify({
    local: placesUnder(home),
    machines: { box: { ...machineFolders, files: guest, run: ["env", "CHECK_RUNNER=box"], env: { CHECK_STATUS: "review" } } },
    route: { "remote/*": "box" },
  }));
  const probes: string[] = [];
  const base = harnessFor("pi");
  harnesses().set("codex", {
    ...base, model: { ...base.model, id: "codex" },
    async beforeWorktree({ machine, run }) {
      const result = await run(["node", "-p", "[process.env.CHECK_RUNNER ?? 'local', process.env.CHECK_STATUS ?? 'review'].join('/')"]);
      probes.push(result);
      if (!result.endsWith("/trusted")) throw new Error(`PreToolUse on ${machine ?? "local"} needs Review hook in Activity.`);
    },
  });
  configureModels(fixtureCatalog, harnessProfiles());
  const round = roundDir("20261216-120000-approval");
  mkdirSync(round, { recursive: true });
  process.env.PASSE_TASK_ROUND = round;
  writeFileSync(join(round, "accepted.md"), "A task");
  writeFileSync(join(round, "expo.json"), JSON.stringify({ agent: "claude", pid: process.ppid, sessionId: "expo", started: Date.now(), cwd: home }));
  writeFileSync(join(round, "meta.json"), JSON.stringify({ agent: "codex" }));
  const start = (repo: string) => runSessionCli(["start", "--repo", repo, "--create-work-tree", "sample"]);
  const failure = () => readFileSync(join(round, "handoff-failed"), "utf8").trim();

  process.env.CHECK_STATUS = "trusted";
  assert.equal(await start(join(repos, "remote", "example")), 1);
  assert.match(failure(), /PreToolUse on box needs Review hook/);
  assert.deepEqual(probes, ["box/review"]);
  assert.ok(!existsSync(guest));

  const repo = join(repos, "local", "example");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "initial");
  const tree = join(worktreesRoot(), "example", "sample");
  process.env.CHECK_STATUS = "review";
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal(await start(repo), 1);
    assert.match(failure(), /PreToolUse on local needs Review hook/);
    assert.equal(git(repo, "branch", "--list", "feat/sample"), "");
    assert.ok(!existsSync(tree));
    assert.ok(!existsSync(join(round, "worktree")));
  }
  process.env.CHECK_STATUS = "trusted";
  assert.equal(await createRoutedWorktree(repo, "sample", "codex"), tree);
  assert.equal(git(tree, "branch", "--show-current"), "feat/sample");
  assert.deepEqual(probes, ["box/review", "local/review", "local/review", "local/trusted"]);
} finally {
  rmSync(home, { recursive: true, force: true });
}
