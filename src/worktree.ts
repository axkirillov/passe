import { execFile, execFileSync } from "node:child_process";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";

import { checkoutFailure, requireRoom } from "./checkout-room.ts";
import { harnessFor } from "./harness-plugins.ts";
import { loadPassConfig } from "./passe-config.ts";
import { taskHome } from "./paths.ts";
import { cloneOnto, existsThere, gitArgv, localPlaces, placesOn, macLines, makeFolder, onMachine, routeFor, runWords, sessionEnv, treeFor } from "./machine.ts";
import { announceWorktree } from "./worktree-hooks.ts";

export function worktreesRoot(): string {
  return localPlaces().root;
}

export function worktreesRootIfSet(): string | undefined {
  try { return worktreesRoot(); } catch { return undefined; }
}

export function expoName(name: string): string {
  return ("expo-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")).slice(0, 72).replace(/-+$/, "");
}

function freshWorktree(name: string, create: (candidate: string) => string): string {
  for (let n = 1; ; n++) {
    const stem = name.slice(0, 78).replace(/-$/, "");
    const candidate = n === 1 ? name : `${stem}-${n}`;
    try { return create(candidate); }
    catch (e) { if (n >= 9 || !/already exists/.test(String(e))) throw e; }
  }
}

export function git(repo: string, ...args: string[]): string {
  const [bin, argv] = gitArgv(repo, args);
  return macLines(repo, execFileSync(bin, argv, {
    encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"],
  }).trim());
}

function ref(repo: string, name: string): boolean {
  try { git(repo, "rev-parse", "--verify", `${name}^{commit}`); return true; } catch { return false; }
}

export function baseBranch(repo: string): string {
  return pickBase(originHead(repo), hasOrigin(repo), (name) => ref(repo, name));
}

export function pickBase(originHead: string | undefined, hasOrigin: boolean, has: (ref: string) => boolean): string {
  if (originHead && has(originHead)) return originHead;
  const prefix = hasOrigin ? "refs/remotes/origin/" : "refs/heads/";
  const names = ["main", "master"].filter((name) => has(`${prefix}${name}`));
  if (names.length !== 1) throw new Error("the default branch is ambiguous or missing; set origin/HEAD before creating a worktree.");
  return `${prefix}${names[0]}`;
}

function originHead(repo: string): string | undefined {
  try { return git(repo, "symbolic-ref", "refs/remotes/origin/HEAD"); } catch { return undefined; }
}

export function hasOrigin(repo: string): boolean {
  try { git(repo, "remote", "get-url", "origin"); return true; } catch { return false; }
}

const refRace = /incorrect old value provided|cannot lock ref/;

export function fetchOrigin(repo: string, fetch = () => fetchOnce(repo), wait = pause): void {
  for (let attempt = 1; ; attempt++) {
    try { fetch(); return; }
    catch (error) {
      const why = String((error as { stderr?: string }).stderr ?? "").trim() || (error as Error).message;
      if (attempt < 3 && refRace.test(why)) { wait(1_000); continue; }
      throw new Error(`git fetch origin failed, so no worktree was created: ${why}`);
    }
  }
}

function fetchOnce(repo: string): void {
  const [bin, argv] = gitArgv(repo, ["fetch", "--quiet", "origin"]);
  execFileSync(bin, argv, {
    encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function mainCheckout(repo: string): string {
  const root = realpathSync(repo);
  if (git(root, "rev-parse", "--show-toplevel") !== root) throw new Error("--repo must name a repository root.");
  const common = realpathSync(resolve(root, git(root, "rev-parse", "--git-common-dir")));
  const main = dirname(common);
  if (realpathSync(join(main, ".git")) !== common) throw new Error("a normal main checkout is required.");
  return main;
}

function rootOf(path: string): string {
  const at = onMachine(path);
  return at ? placesOn(at.machine).root : worktreesRoot();
}

export function requireWorktree(path: string, root = rootOf(path)): string {
  const cwd = realpathSync(path);
  const base = realpathSync(root);
  const within = relative(base, cwd);
  if (!within || within === ".." || within.startsWith("../") || isAbsolute(within)) {
    throw new Error(`worktrees must be inside ${root}.`);
  }
  const top = git(cwd, "rev-parse", "--show-toplevel");
  if (top !== cwd) throw new Error(`a session must start at the worktree root: Git reports ${top}, but Passe selected ${cwd}.`);
  const own = realpathSync(resolve(cwd, git(cwd, "rev-parse", "--git-dir")));
  const common = realpathSync(resolve(cwd, git(cwd, "rev-parse", "--git-common-dir")));
  if (own === common) throw new Error("a session needs a linked worktree, not the main checkout.");
  return cwd;
}

export function checkWorktreeName(name: string): void {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 80) {
    throw new Error("the worktree name must be a short lowercase kebab-case name (at most 80 characters).");
  }
}

export function branchForWorktree(name: string) {
  return loadPassConfig().worktreeBranchPrefix + name;
}

export function createWorktree(repo: string, name: string, root = worktreesRoot()): string {
  checkWorktreeName(name);
  const main = mainCheckout(repo);
  const branch = branchForWorktree(name);
  const target = join(root, basename(main), name);
  requireRoom(target, main);
  if (hasOrigin(main)) fetchOrigin(main);
  if (exists(target) || ref(main, `refs/heads/${branch}`) || ref(main, `refs/remotes/origin/${branch}`)) {
    throw new Error(`worktree ${target} or branch ${branch} already exists; choose another name.`);
  }
  const base = baseBranch(main);
  makeFolder(dirname(target));
  const parent = realpathSync(dirname(target));
  const central = realpathSync(root);
  if (dirname(parent) !== central) throw new Error("the repository's worktree directory points outside the central worktree root.");
  const [bin, argv] = gitArgv(main, ["worktree", "add", "-b", branch, target, base]);
  const start = git(main, "rev-parse", `${base}^{commit}`);
  try {
    execFileSync(bin, argv, {
      encoding: "utf8", timeout: 300_000, stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    throw checkoutFailure(error, target, main, dropFailedBranch(main, branch, start, target, error));
  }
  const made = realpathSync(target);
  announceWorktree({ worktree: made, main, how: "created" });
  return made;
}

function dropFailedBranch(main: string, branch: string, start: string, target: string, error: unknown): string | undefined {
  if (/already exists/.test(String((error as { stderr?: string }).stderr))) return undefined;
  if (exists(target)) return `The incomplete worktree ${target} and its branch ${branch} are still there.`;
  if (!ref(main, `refs/heads/${branch}`)) return undefined;
  try { git(main, "update-ref", "-d", `refs/heads/${branch}`, start); }
  catch { return `The unused branch ${branch} could not be removed.`; }
  try { git(main, "config", "--remove-section", `branch.${branch}`); } catch {}
  return undefined;
}

function cloneSource(repo: string): string {
  const main = mainCheckout(repo);
  try { return git(main, "remote", "get-url", "origin"); }
  catch { return main; }
}

const execute = promisify(execFile);

export async function createRoutedWorktree(repo: string, name: string, agent: string, options: { fresh?: boolean; root?: string } = {}): Promise<string> {
  checkWorktreeName(name);
  const machine = options.root === undefined ? routeFor(repo) : undefined;
  await harnessFor(agent).beforeWorktree?.({
    machine, taskHome: taskHome(),
    async run(argv) {
      const [file, ...args] = machine ? runWords(machine, argv, { env: sessionEnv(machine) }) : argv;
      const result = await execute(file, args, { cwd: homedir(), encoding: "utf8", timeout: 45_000, maxBuffer: 2 ** 21 });
      return result.stdout.trim();
    },
  });
  const create = (candidate: string) => machine ? createMachineWorktree(repo, candidate, machine) : createWorktree(repo, candidate, options.root);
  return options.fresh ? freshWorktree(name, create) : create(name);
}

export function createMachineWorktree(repo: string, name: string, machine: string, repos?: string): string {
  checkWorktreeName(name);
  const { clone, root } = treeFor(repo, machine, repos);
  if (!exists(clone)) {
    if (!existsSync(repo)) throw new Error(`${repo} does not exist, so it cannot be cloned onto the machine ${machine}.`);
    requireRoom(clone, repo);
    cloneOnto(cloneSource(repo), clone);
  }
  return createWorktree(clone, name, root);
}

function exists(path: string): boolean {
  const there = existsThere(path);
  if (there !== undefined) return there;
  try { lstatSync(path); return true; } catch { return false; }
}
