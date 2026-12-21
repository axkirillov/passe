import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";

import { taskHome } from "./paths.ts";
import type { PluginPullRequests, PullRequest, PullRequestOwner } from "./plugin-api.ts";
import { taskOf } from "./about.ts";
import { passEnv } from "./pass-env.ts";
import { forgetMachinePrs, machineCheckouts } from "./machine-prs.ts";

const exec = promisify(execFile);

export type Pr = PullRequest;

let provider: PluginPullRequests | undefined;

export function usePullRequests(next: PluginPullRequests | undefined): void {
  if (next === provider) return;
  provider = next;
  forgetPrs();
}

export function checkedLinks(links: Pr[]): Pr[] {
  if (!Array.isArray(links) || !links.every(link => Number.isSafeInteger(link?.number) && link.number > 0 &&
    typeof link.url === "string" && /^https?:\/\//i.test(link.url) && URL.canParse(link.url))) {
    throw new Error("pullRequests must return an array of PR numbers and HTTP(S) URLs.");
  }
  return links.map(({ number, url }) => ({ number, url }));
}

export function linksFor(row: PullRequestOwner & { cwd: string }): { pr?: Pr; prs?: Pr[] } {
  if (!provider) return { pr: prOf(row.cwd) };
  try {
    const { taskId, sessionId, recordId } = row;
    const prs = checkedLinks(provider({ taskId, sessionId, recordId }, taskHome()));
    return { pr: prs[0], prs };
  } catch {
    return { pr: undefined, prs: [] };
  }
}

const askAgainMs = 60_000;
const spawnMs = 20_000;
const mostPrs = 20;

type Place = { gitdir: string; remote: boolean };
type Lookup = { status: "found" | "no-match" | "invalid-response" | "gh-failed"; pr?: Pr; exitCode?: number };
type Entry = { status: Lookup["status"] | "no-gitdir" | "no-remote" | "no-branch" | "no-gh" | "looking-up"; branch?: string; repo?: string; pr?: Pr; exitCode?: number; askedAt?: number };

let roots = new Map<string, string>();

let places = new Map<string, Place | undefined>();
let known = new Map<string, Entry>();

export function prOf(cwd: string): Pr | undefined {
  return known.get(roots.get(cwd) ?? cwd)?.pr;
}

export function prLookup(cwd: string) {
  const worktree = roots.get(cwd);
  const entry = worktree ? known.get(worktree) : undefined;
  return { branch: entry?.branch, lookup: entry?.status ?? "pending", resolved: entry?.pr?.number ?? null, exitCode: entry?.exitCode };
}

export function forgetPrs(): void {
  roots.clear();
  forgetMachinePrs();
  places = new Map();
  known = new Map();
}

let inFlight: Promise<void> | undefined;

export async function repr(cwds: Iterable<string>, now = Date.now()): Promise<void> {
  if (provider) return;
  if (inFlight) return inFlight;
  inFlight = sweep(cwds, now).finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}

async function sweep(cwds: Iterable<string>, now: number): Promise<void> {
  const dirs = new Set(cwds);
  const guests = await machineCheckouts(dirs, now);
  roots = new Map([...dirs].map(cwd => [cwd, guests.has(cwd) ? guests.get(cwd)?.root ?? cwd : taskOf(cwd)]));
  const machineRoots = new Map([...guests].map(([cwd, checkout]) => [checkout?.root ?? cwd, checkout]));
  const worktrees = new Set(roots.values());
  for (const gone of [...known.keys()].filter((w) => !worktrees.has(w))) known.delete(gone);
  for (const gone of [...places.keys()].filter((w) => !worktrees.has(w))) places.delete(gone);

  const gh = binary();
  const due: (() => Promise<void>)[] = [];

  for (const worktree of worktrees) {
    const guest = machineRoots.get(worktree);
    const local = machineRoots.has(worktree) ? undefined : await place(worktree);
    const repo = guest?.repo;
    const remote = Boolean(repo || local?.remote);
    const branch = guest?.branch ?? (local?.remote ? await branchIn(join(local.gitdir, "HEAD")) : undefined);
    if (!remote || !branch || !gh) {
      const status = !guest && !local ? "no-gitdir" : !remote ? "no-remote" : !branch ? "no-branch" : "no-gh";
      known.set(worktree, { branch, status });
      continue;
    }
    const had = known.get(worktree);
    if (had?.branch === branch && had.repo === repo && (had.pr || (had.askedAt !== undefined && now - had.askedAt < askAgainMs))) continue;
    known.set(worktree, { branch, repo, status: "looking-up" });
    due.push(async () => {
      const result = await ask(gh, worktree, branch, local?.gitdir, repo);
      known.set(worktree, { ...result, branch, repo, askedAt: now });
    });
  }
  const jobs = due.values();
  await Promise.all(Array.from({ length: Math.min(4, due.length) }, async () => {
    for (const job of jobs) await job();
  }));
}

async function ask(gh: string, worktree: string, branch: string, gitdir?: string, repo?: string): Promise<Lookup> {
  const args = [
    "pr",
    "list",
    "--head",
    branch,
    "--state",
    "all",
    "--json",
    "number,url,createdAt",
    "--limit",
    String(mostPrs),
  ];
  try {
    if (repo) args.push("--repo", repo);
    const env = { ...process.env };
    if (gitdir) env.GIT_DIR = gitdir;
    else {
      delete env.GIT_DIR;
      delete env.GIT_WORK_TREE;
    }
    const { stdout } = await exec(gh, args, { cwd: repo ? "/" : worktree, env, encoding: "utf8", timeout: spawnMs });
    return lookupResult(stdout);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return { status: "gh-failed", ...(typeof code === "number" ? { exitCode: code } : {}) };
  }
}

export function lookupResult(json: string): Lookup {
  let rows: unknown;
  try {
    rows = JSON.parse(json);
  } catch {
    return { status: "invalid-response" };
  }
  if (!Array.isArray(rows)) return { status: "invalid-response" };
  if (!rows.length) return { status: "no-match" };

  let best: { number: number; url: string; createdAt: string } | undefined;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const pr = row as { number?: unknown; url?: unknown; createdAt?: unknown };
    if (typeof pr.number !== "number" || typeof pr.url !== "string") continue;
    const createdAt = typeof pr.createdAt === "string" ? pr.createdAt : "";
    if (best === undefined || createdAt > best.createdAt) {
      best = { number: pr.number, url: pr.url, createdAt };
    }
  }
  return best ? { status: "found", pr: { number: best.number, url: best.url } } : { status: "invalid-response" };
}

async function place(worktree: string): Promise<Place | undefined> {
  if (places.has(worktree)) return places.get(worktree);
  const found = await look(worktree);
  places.set(worktree, found);
  return found;
}

async function look(worktree: string): Promise<Place | undefined> {
  const dot = join(worktree, ".git");
  let linked: boolean;
  try {
    linked = (await lstat(dot)).isFile();
  } catch {
    return undefined;
  }

  const gitdir = linked ? await pointedAt(worktree, dot) : dot;
  if (!gitdir) return undefined;
  const common = linked ? resolve(gitdir, (await read(join(gitdir, "commondir"))).trim() || "../..") : gitdir;
  return { gitdir, remote: /\[remote "/.test(await read(join(common, "config"))) };
}

async function pointedAt(worktree: string, dot: string): Promise<string | undefined> {
  const said = /^gitdir:\s*(.+)$/m.exec(await read(dot));
  if (!said) return undefined;
  const path = said[1].trim();
  if (!isAbsolute(path)) return resolve(worktree, path);
  return path;
}

export async function branchIn(head: string): Promise<string | undefined> {
  const named = /^ref:\s*refs\/heads\/(.+)$/m.exec(await read(head));
  return named ? named[1].trim() || undefined : undefined;
}

async function read(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

export function binary(): string | undefined {
  const named = passEnv("GH");
  const paths = named ? [named] : ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"];
  return paths.find((path) => {
    try {
      accessSync(path, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}
