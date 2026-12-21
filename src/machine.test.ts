import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { installMachineFixture, machineFolders, placesUnder } from "./fixture-machines.ts";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-machine-")));
const view = join(home, "OrbStack");
const machine = join(view, "box");
mkdirSync(machine, { recursive: true });
process.env.RELAY_QUEUE_DIR = join(home, "queue");
mkdirSync(process.env.RELAY_QUEUE_DIR);
process.env.PASSE_GH = join(home, "gh");
writeFileSync(process.env.PASSE_GH, "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const calls = join(home, "box-calls");
const box = join(home, "box");
writeFileSync(box, `#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const { appendFileSync } = require("node:fs");
const root = ${JSON.stringify(machine)};
const host = ${JSON.stringify(home)};
const rest = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, rest.join(" ") + "\\n");
if (rest[0] === "printenv" && rest[1] === "HOME") { console.log("/home/me"); process.exit(0); }
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(AUTHOR|COMMITTER)_/.test(k)));
const ran = spawnSync(rest[0], rest.slice(1).map((a) => a.startsWith("/") && !a.startsWith("/Users/") && !a.startsWith(host) ? root + a : a), {
  encoding: "utf8",
  env: { ...cleanEnv, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "user.useConfigOnly", GIT_CONFIG_VALUE_0: "true" },
});
process.stdout.write(ran.stdout.split(root).join(""));
process.stderr.write(ran.stderr.split(root).join(""));
process.exit(ran.status ?? 1);
`, { mode: 0o755 });
const task = join(home, "task");
const settings = installMachineFixture(task);
const boxSettings = { ...machineFolders, run: [box], files: machine, shared: ["/Users"], prompt: "Task runs in box.", link: ["AGENTS.md", "CLAUDE.md", ".claude/skills/*", ".pi/skills/*"] };
writeFileSync(settings, JSON.stringify({ local: placesUnder(home), machines: { box: boxSettings }, route: { "org/*": "box", "me/scratch": "box" } }));

const { gitArgv, machineOfPidDomain, machineRunning, placesOn, macLines, onMac, onMachine, initialTaskPrompt, treeFor } = await import("./machine.ts");
const { cloneArgs, commandOn, machineFolder, machineHome, machineNamed, resolveMachineHome, routeFor } = await import(pathToFileURL(join(dirname(settings), "machine-provider.ts")).href);
const { createMachineWorktree, git, requireWorktree } = await import("./worktree.ts");
const { readTreeAt, removeTree } = await import("./teardown.ts");
const { archiveCaller, close, settleArchiving, unarchive } = await import("./archive.ts");
const { all: allArchived } = await import("./archived.ts");
const { keyOf, read: readRequest } = await import("./parked.ts");

import type { Session } from "./line.ts";
import type { Opened, OpenRequest } from "./lifecycle.ts";

const who = ["-c", "user.name=Test", "-c", "user.email=test@example.invalid"];
const local = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

try {
  assert.deepEqual(onMachine(join(view, "box", "home", "me", "x")), { machine: "box", inside: "/home/me/x" });
  assert.deepEqual(onMachine(join(view, "box")), { machine: "box", inside: "/" });
  assert.equal(onMachine(join(view, "docker", "volumes")), undefined, "a folder beside the machine's files is not on it");
  assert.equal(onMachine(join(home, "elsewhere")), undefined);
  assert.equal(onMachine("--porcelain"), undefined);
  assert.equal(onMac("box", "/home/me/x"), join(view, "box", "home", "me", "x"));
  assert.equal(onMac("box", "/Users/me/.passe"), "/Users/me/.passe", "shared folders keep their path on the machine");
  assert.throws(() => onMac("box", "development/worktrees"), /expected an absolute path inside the machine box/);
  assert.throws(() => onMac("box", ""), /expected an absolute path inside the machine box/);
  assert.deepEqual(gitArgv("/tmp/repo", ["status"]), ["git", ["-C", "/tmp/repo", "status"]]);
  assert.deepEqual(
    gitArgv(join(view, "box", "r"), ["worktree", "add", join(view, "box", "w"), join(view, "other", "w")]),
    [box, ["git", "-C", "/r", "worktree", "add", "/w", join(view, "other", "w")]],
    "only paths in the same machine are translated",
  );
  assert.equal(macLines(join(view, "box", "r"), "/r/.git\n M file\n3"), `${join(view, "box", "r", ".git")}\n M file\n3`);
  assert.equal(macLines("/tmp/r", "/tmp/r/.git"), "/tmp/r/.git");
  assert.equal(machineFolder("~/development/repos", "/home/me"), "/home/me/development/repos");
  assert.equal(machineFolder("~", "/home/me"), "/home/me");
  assert.equal(machineFolder("/srv/repos", "/home/me"), "/srv/repos");
  assert.equal(machineFolder("/srv/repos", ""), "/srv/repos");
  assert.throws(() => machineFolder("~/development/worktrees", ""), /expected an absolute home folder/);
  assert.throws(() => machineFolder("~", "relative"), /expected an absolute home folder/);
  assert.throws(() => machineFolder("~/development/worktrees", "/home/me\n/extra"), /expected an absolute home folder/);

  const probeOutputs = ["", "   \n", "/home/me\n"];
  const retryDelays: number[] = [];
  assert.equal(resolveMachineHome("box", () => probeOutputs.shift()!, (ms: number) => retryDelays.push(ms)), "/home/me");
  assert.deepEqual(retryDelays, [50, 50]);

  const emptyDelays: number[] = [];
  assert.throws(
    () => resolveMachineHome("box", () => "", (ms: number) => emptyDelays.push(ms)),
    /could not read HOME on the machine box: printenv HOME returned empty output/,
  );
  assert.deepEqual(emptyDelays, [50, 50]);
  assert.throws(
    () => resolveMachineHome("box", () => "relative/home", () => {}),
    /could not read HOME on the machine box: expected an absolute path/,
  );
  assert.throws(
    () => resolveMachineHome("box", () => "/home/a\n/home/b", () => {}),
    /could not read HOME on the machine box: expected an absolute path/,
  );

  const routed = join(home, "mac-repos");
  assert.equal(routeFor(join(routed, "org", "app"), undefined, routed), "box", "* matches one part of the name");
  assert.equal(routeFor(join(routed, "me", "scratch"), undefined, routed), "box");
  assert.equal(routeFor(join(routed, "me", "other"), undefined, routed), undefined, "a repository no pattern matches runs on the Mac");
  assert.equal(routeFor(join(routed, "org", "app", "sub"), undefined, routed), undefined, "* does not cross a /");
  assert.equal(routeFor(join(home, "elsewhere"), undefined, routed), undefined);

  const enter = `${box} sh -c cd "$1" && shift && exec "$@" sh /home/me/w`;
  assert.equal(commandOn(machineNamed("box"), `${enter} env -u CLAUDECODE A=1 claude --resume x`), "claude");
  assert.equal(commandOn(machineNamed("box"), `${box} pi`), "pi");
  assert.equal(commandOn(machineNamed("box"), "/usr/bin/claude --resume x"), undefined, "a Mac process is not on the machine");
  assert.equal(machineRunning(`${enter} env /home/me/.local/bin/pi`, "pi"), "box");
  assert.equal(machineRunning(`${enter} env claude the pi review`, "pi"), undefined);

  mkdirSync(join(machine, "etc"));
  writeFileSync(join(machine, "etc", "machine-id"), "abc\n");
  assert.equal(machineOfPidDomain("linux:abc:4026531836"), "box", "a record belongs to the machine whose id its pidDomain names");
  assert.equal(machineOfPidDomain("linux:other:4026531836"), undefined);
  assert.equal(machineOfPidDomain(undefined), undefined);

  process.env.HOME = home;
  const macRepos = join(home, "development", "repos");
  const bare = join(home, "app.git");
  local("init", "--quiet", "--bare", "-b", "main", bare);
  const seed = join(home, "seed");
  local("clone", "--quiet", bare, seed);
  writeFileSync(join(seed, "README.md"), "app\n");
  local("-C", seed, "add", "README.md");
  local("-C", seed, ...who, "commit", "--quiet", "-m", "initial");
  local("-C", seed, "push", "--quiet", "origin", "HEAD:main");
  const clone = join(machine, "home", "me", "development", "repos", "org", "app");
  local("clone", "--quiet", bare, clone);
  const macApp = join(macRepos, "org", "app");
  mkdirSync(join(macApp, ".claude", "skills", "one"), { recursive: true });
  writeFileSync(join(macApp, "CLAUDE.md"), "rules\n");

  const boxMachine = "box";
  assert.equal(initialTaskPrompt(clone, "Start."), "Start.\n\nTask runs in box.");
  assert.equal(initialTaskPrompt(seed, "Start."), "Start.");
  assert.deepEqual(treeFor(join(macRepos, "org", "app"), boxMachine, macRepos), {
    clone,
    root: join(machine, "home", "me", "development", "worktrees"),
  });
  assert.deepEqual(cloneArgs("ssh://git@github.com/org/app.git", "/home/me/r/app"), ["git", "clone", "--quiet", "--filter=blob:none", "ssh://git@github.com/org/app.git", "/home/me/r/app"], "a remote origin gives a blobless clone");
  assert.deepEqual(cloneArgs("git@github.com:org/app.git", "/home/me/r/app")[3], "--filter=blob:none");
  assert.deepEqual(cloneArgs("/Users/me/repos/scratch", "/home/me/r/scratch"), ["git", "clone", "--quiet", "/Users/me/repos/scratch", "/home/me/r/scratch"], "a Mac path gives a full clone");
  assert.deepEqual(treeFor(join(macRepos, "org", "missing"), boxMachine, macRepos), {
    clone: join(machine, "home", "me", "development", "repos", "org", "missing"),
    root: join(machine, "home", "me", "development", "worktrees"),
  });
  assert.throws(() => treeFor(join(home, "outside", "app"), boxMachine, macRepos), /must be inside/);

  const tree = createMachineWorktree(join(macRepos, "org", "app"), "feature", boxMachine, macRepos);
  assert.equal(tree, join(machine, "home", "me", "development", "worktrees", "app", "feature"));
  assert.equal(git(tree, "rev-parse", "--show-toplevel"), tree, "git answers in Mac view paths");
  assert.equal(git(tree, "symbolic-ref", "--short", "HEAD"), "feat/feature");
  assert.equal(readlinkSync(join(tree, ".claude", "skills", "one")), join(macApp, ".claude", "skills", "one"), "the machines plugin links each skill from the Mac repo");
  assert.equal(readlinkSync(join(tree, "CLAUDE.md")), join(macApp, "CLAUDE.md"), "a plain file is linked, not copied");
  assert.ok(!lstatSync(join(tree, ".claude", "skills")).isSymbolicLink());
  assert.match(execFileSync("cat", [calls], { encoding: "utf8" }), /^git -C \/home\/me\/development\/repos\/org\/app worktree add -b feat\/feature \/home\/me\/development\/worktrees\/app\/feature /m);
  assert.match(
    execFileSync("cat", [calls], { encoding: "utf8" }),
    /^sh -c .* \/home\/me\/development\/worktrees\/app\/feature\n(.*\n)*git -C \S+ worktree add /m,
    "the machine, not the Mac's cached view of it, says whether the new worktree exists before git makes it",
  );
  assert.throws(() => createMachineWorktree(join(macRepos, "org", "app"), "feature", boxMachine, macRepos), /already exists/);
  assert.equal(requireWorktree(tree), tree, "a machine's worktree is checked against the machine's worktrees folder");
  assert.throws(() => requireWorktree(clone), /worktrees must be inside/);
  writeFileSync(settings, JSON.stringify({ local: placesUnder(home), machines: { other: { ...boxSettings, files: join(view, "other") } } }));
  assert.equal(onMachine(tree), undefined, "a tree under no named machine's files is a Mac path");
  assert.throws(() => requireWorktree(tree), Error, "and it is outside the Mac's worktrees folder");
  writeFileSync(settings, JSON.stringify({ local: placesUnder(home), machines: { box: boxSettings }, route: { "org/*": "box", "me/scratch": "box" } }));

  const read = await readTreeAt(tree);
  assert.deepEqual(read, { worktree: tree, branch: "feat/feature", dirty: 2, unpushed: 0 }, "the CLAUDE.md link and the skills folder are untracked");
  const refused = await removeTree(tree, undefined, false);
  assert.equal(refused.ok, false, "a dirty worktree on the machine is not removed");
  assert.ok(existsSync(tree));
  const removed = await removeTree(tree, undefined, true);
  assert.equal(removed.ok, true, JSON.stringify(removed));
  assert.ok(!existsSync(tree));
  assert.equal(local("-C", clone, "branch", "--list", "feat/feature"), "", "an unchanged branch is deleted with the worktree");

  const finished = createMachineWorktree(join(macRepos, "org", "app"), "finished", boxMachine, macRepos);
  writeFileSync(join(finished, "README.md"), "app, changed\n");
  writeFileSync(join(finished, "loose.txt"), "untracked\n");
  const boxSession = {
    agent: "claude", pid: 4_000, sessionId: "sid-box", cwd: finished, name: "?", repo: "app", worktree: "finished",
    status: "idle", address: "passe:@1.%1", first: false, steps: [], tooFull: false, bucket: "idle", detail: "turn ended", machine: "box",
  } as unknown as Session;
  const asked = await close(boxSession, async () => ({ ok: true }));
  assert.equal(asked.ok, true, JSON.stringify(asked));
  const called = archiveCaller(boxSession, "Finished.\n");
  assert.equal(called.ok, true, JSON.stringify(called));
  const closed: string[] = [];
  const settled = await settleArchiving({
    sessions: [boxSession],
    close: (s) => { closed.push(s.sessionId); return { ok: true }; },
    now: () => 1_700_000_000_000,
  });
  assert.deepEqual(settled.map((r) => r.ok), [true], JSON.stringify(settled));
  assert.deepEqual(closed, ["sid-box"], "the machine's session is closed");
  assert.ok(!existsSync(finished), "the machine's worktree is removed");
  assert.equal(readRequest(keyOf(finished)), undefined, "the archive request is settled, so it is not asked again");
  assert.equal(local("-C", clone, "branch", "--list", "feat/finished"), "", "its branch is gone from the machine's clone");
  assert.match(readFileSync(calls, "utf8"), /^env GIT_INDEX_FILE=\S+ git -C \/home\/me\/development\/worktrees\/app\/finished add --update/m, "the stash's scratch index reaches git on the machine");
  const [record] = allArchived();
  assert.ok(record, "an archive record is kept");
  assert.equal(record.binned, true, "closing through passe task done puts the session in the bin");
  assert.equal(record.main, clone);
  assert.ok(record.stash, "its uncommitted work is kept");
  assert.equal(local("-C", clone, "rev-parse", "--verify", record.stashRef!), record.stash, "the stash is pinned in the machine's clone");

  const launched: OpenRequest[] = [];
  const launch = async (request: OpenRequest): Promise<Opened> => {
    launched.push(request);
    return { ok: true, session: { ...boxSession, sessionId: "fresh" }, reused: false };
  };
  const back = await unarchive(record, { model: "opus", effort: "high" }, launch);
  assert.equal(back.ok, true, JSON.stringify(back));
  assert.equal(launched[0]!.cwd, finished);
  assert.equal(readFileSync(join(finished, "README.md"), "utf8"), "app, changed\n");
  assert.equal(readFileSync(join(finished, "loose.txt"), "utf8"), "untracked\n");
  assert.equal(git(finished, "symbolic-ref", "--short", "HEAD"), "feat/finished");

  assert.throws(() => createMachineWorktree(join(macRepos, "org", "missing"), "first", boxMachine, macRepos), /does not exist, so it cannot be cloned/);

  const macRemote = join(macRepos, "org", "auto-remote");
  local("clone", "--quiet", bare, macRemote);
  const sharedAgents = join(home, "shared-agents.md");
  writeFileSync(sharedAgents, "shared\n");
  symlinkSync(sharedAgents, join(macRemote, "AGENTS.md"));
  mkdirSync(join(macRemote, ".pi", "skills", "deploy"), { recursive: true });
  assert.throws(() => createMachineWorktree(macRemote, "Bad Name", boxMachine, macRepos), /lowercase kebab-case/);
  assert.ok(!existsSync(join(machine, "home", "me", "development", "repos", "org", "auto-remote")), "invalid worktree name fails before cloning");

  const clonedTree = createMachineWorktree(macRemote, "first", boxMachine, macRepos);
  const boxRemoteClone = join(machine, "home", "me", "development", "repos", "org", "auto-remote");
  assert.ok(existsSync(boxRemoteClone), "missing remote repo is cloned onto the machine");
  assert.equal(local("-C", boxRemoteClone, "remote", "get-url", "origin"), bare, "the machine's clone keeps the Mac repo's origin remote");
  assert.equal(clonedTree, join(machine, "home", "me", "development", "worktrees", "auto-remote", "first"));
  const boxCalls = readFileSync(calls, "utf8");
  const madeReposFolder = boxCalls.indexOf("mkdir -p /home/me/development/repos/org\n");
  assert.ok(madeReposFolder >= 0 && madeReposFolder < boxCalls.indexOf("git clone"), "the clone's folder is made on the machine before cloning, not through the Mac's view");
  assert.match(boxCalls, /^mkdir -p \/home\/me\/development\/worktrees\/auto-remote\n/m, "the worktree's folder is made on the machine");
  assert.equal(readlinkSync(join(clonedTree, "AGENTS.md")), sharedAgents, "untracked AGENTS.md symlink is linked from the Mac repo");
  assert.equal(readlinkSync(join(clonedTree, ".pi", "skills", "deploy")), join(macRemote, ".pi", "skills", "deploy"), "untracked skills are linked from the Mac repo");

  const macLocal = join(macRepos, "me", "scratch");
  mkdirSync(macLocal, { recursive: true });
  local("init", "--quiet", "-b", "main", macLocal);
  writeFileSync(join(macLocal, "notes.txt"), "hi\n");
  writeFileSync(join(macLocal, "CLAUDE.md"), "local rules\n");
  local("-C", macLocal, "add", "notes.txt");
  local("-C", macLocal, ...who, "commit", "--quiet", "-m", "initial");

  const localTree = createMachineWorktree(macLocal, "scratch-task", boxMachine, macRepos);
  const boxLocalClone = join(machine, "home", "me", "development", "repos", "me", "scratch");
  assert.ok(existsSync(boxLocalClone), "missing local-only repo is cloned from the Mac path");
  assert.equal(local("-C", boxLocalClone, "remote", "get-url", "origin"), macLocal, "a local-only clone on the machine points origin at the Mac repo");
  assert.equal(readFileSync(join(localTree, "notes.txt"), "utf8"), "hi\n");
  assert.equal(readFileSync(join(localTree, "CLAUDE.md"), "utf8"), "local rules\n");

  const flakyMarker = join(home, "flaky-seen");
  const flakyBox = join(home, "flaky-box");
  writeFileSync(flakyBox, `#!/usr/bin/env node
const { existsSync, writeFileSync } = require("node:fs");
const marker = ${JSON.stringify(flakyMarker)};
if (process.argv[2] === "--second-user") {
  console.log("/home/second");
  process.exit(0);
}
if (!existsSync(marker)) {
  writeFileSync(marker, "1");
  process.exit(0);
}
console.log("/home/flaky");
`, { mode: 0o755 });
  const emptyBox = join(home, "empty-box");
  writeFileSync(emptyBox, "#!/usr/bin/env node\nprocess.exit(0);\n", { mode: 0o755 });
  writeFileSync(settings, JSON.stringify({
    machines: {
      flaky: { ...machineFolders, run: [flakyBox], files: join(view, "flaky") },
      empty: { ...machineFolders, run: [emptyBox], files: join(view, "empty") },
    },
  }));
  assert.equal(machineHome("flaky"), "/home/flaky");
  assert.throws(() => placesOn("empty"), /could not read HOME on the machine empty: printenv HOME returned empty output/);
  writeFileSync(settings, JSON.stringify({
    machines: {
      flaky: { ...machineFolders, run: [flakyBox, "--second-user"], files: join(view, "flaky") },
    },
  }));
  assert.equal(machineHome("flaky"), "/home/second");
} finally {
  rmSync(home, { recursive: true, force: true });
}
