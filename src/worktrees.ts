import { execFile } from "node:child_process";
import { readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import { linked } from "./about.ts";
import { ago } from "./line.ts";
import { binary, run } from "./git.ts";
import { all as parkRecords } from "./parked.ts";
import { binary as ghBinary } from "./prs.ts";
import type { Torn } from "./teardown.ts";
import { pickBase, worktreesRoot } from "./worktree.ts";

const exec = promisify(execFile);

export type Landed = "history" | "github" | "no" | "unknown" | "forgotten";

export type Tree = {
  path: string;
  repo: string;
  name: string;
  branch?: string;
  head?: string;
  dirty: number;
  unpushed: number;
  committedAt: number;
  session?: string;
  parked: boolean;
  landed: Landed;
  pr?: number;
  finished: boolean;
};

export type Held = { sessionId: string; cwd: string };

export type Pruned = Torn | { changed: Tree };

type Place = { path: string; repo: string; name: string };

type State = { branch?: string; head?: string; dirty: number; unpushed: number; committedAt: number; known: boolean };

type Read = Place & State & { session?: string; parked: boolean };

type Repo = { main?: string; tipsInMain?: Set<string>; remote: boolean };

const unread: State = { dirty: 0, unpushed: 0, committedAt: 0, known: false };

const spawnMs = 20_000;
const mostPrs = 20;

let repos = new Map<string, Repo>();
const merged = new Map<string, number>();

export async function worktrees(live: Iterable<Held> = []): Promise<Tree[]> {
  const on = sessions(live);
  const resting = parkedPaths();
  const git = binary();
  const all = places();
  const guessed = samplesOf(all);
  const early = git ? repoFacts(git, guessed) : undefined;
  const read = await Promise.all(all.map((place) => readPlace(git, place, on, resting)));
  repos = git && early ? await settledFacts(git, samplesOf(read), guessed, early) : new Map();
  const found = await Promise.all(read.map((one) => tree(git, one, repos.get(one.repo))));
  return found.sort((a, b) => b.committedAt - a.committedAt || a.path.localeCompare(b.path));
}

export async function treeAt(path: string, live: Iterable<Held> = []): Promise<Tree | null> {
  const place = places().find((one) => one.path === path);
  if (!place) return null;
  const git = binary();
  const read = await readPlace(git, place, sessions(live), parkedPaths());
  const repo = git ? (await repoFacts(git, samplesOf([read]))).get(place.repo) : undefined;
  if (repo) repos.set(place.repo, repo);
  return tree(git, read, repo);
}

export async function confirmLanded(trees: Tree[]): Promise<Tree[]> {
  const gh = ghBinary();
  return Promise.all(
    trees.map(async (t) => {
      const repo = repos.get(t.repo);
      if (t.landed !== "no" || !t.branch || !t.head || !repo?.remote || !repo.main || t.dirty > 0 || t.unpushed > 0) return t;
      if (!gh) return { ...t, landed: "unknown" as const };
      const said = await askMerged(gh, t.path, t.branch, t.head, shortName(repo.main));
      if (said === "failed") return { ...t, landed: "unknown" as const };
      if (said === "none") return t;
      merged.set(key(t), said);
      return finishing({ ...t, landed: "github", pr: said });
    }),
  );
}

export function forgetLanded(): void {
  merged.clear();
}

export function moved(was: Tree, now: Tree): boolean {
  return (
    was.dirty !== now.dirty ||
    was.unpushed !== now.unpushed ||
    was.branch !== now.branch ||
    was.head !== now.head ||
    was.session !== now.session ||
    was.parked !== now.parked
  );
}

function sessions(live: Iterable<Held>): Map<string, string> {
  const out = new Map<string, string>();
  for (const one of live) {
    const at = real(one.cwd);
    if (!out.has(at)) out.set(at, one.sessionId);
  }
  return out;
}

function parkedPaths(): Set<string> {
  return new Set(parkRecords().filter((one) => one.mode === "park").map((one) => real(one.cwd)));
}

function places(): Place[] {
  const out: Place[] = [];
  const root = worktreesRoot();
  let base: string;
  try {
    base = realpathSync(root);
  } catch {
    return out;
  }
  for (const repo of within(base)) {
    for (const name of within(join(base, repo))) {
      const path = join(base, repo, name);
      if (linked(path)) out.push({ path, repo, name });
    }
  }
  return out;
}

function within(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

async function readPlace(git: string | undefined, place: Place, on: Map<string, string>, resting: Set<string>): Promise<Read> {
  return {
    ...place,
    ...(git ? await readOne(git, place.path) : unread),
    session: on.get(place.path),
    parked: resting.has(place.path),
  };
}

async function readOne(git: string, at: string): Promise<State> {
  const [state, last] = await Promise.all([
    run(git, ["-C", at, "-c", "core.untrackedCache=true", "status", "--porcelain=v2", "--branch"]),
    run(git, ["-C", at, "log", "-1", "--format=%ct"]),
  ]);
  const seconds = Number(last.out.trim());
  return {
    ...stateOf(state.out),
    known: state.ok,
    committedAt: last.ok && Number.isFinite(seconds) ? seconds * 1000 : 0,
  };
}

export function stateOf(porcelain: string): { branch?: string; head?: string; dirty: number; unpushed: number } {
  let branch: string | undefined;
  let head: string | undefined;
  let unpushed = 0;
  let dirty = 0;
  for (const line of porcelain.split("\n")) {
    if (line.startsWith("# branch.head ")) {
      const said = line.slice("# branch.head ".length).trim();
      if (said && said !== "(detached)") branch = said;
    } else if (line.startsWith("# branch.oid ")) {
      const said = line.slice("# branch.oid ".length).trim();
      if (/^[0-9a-f]{40,64}$/.test(said)) head = said;
    } else if (line.startsWith("# branch.ab ")) {
      const ahead = /\+(\d+)/.exec(line.slice("# branch.ab ".length));
      if (ahead) unpushed = Number(ahead[1]);
    } else if (line.trim() && !line.startsWith("#")) {
      dirty++;
    }
  }
  return { branch, head, dirty, unpushed };
}

function samplesOf(places: (Place & { known?: boolean })[]): Map<string, string> {
  const samples = new Map<string, string>();
  for (const one of places) if (one.known !== false && !samples.has(one.repo)) samples.set(one.repo, one.path);
  return samples;
}

async function settledFacts(git: string, samples: Map<string, string>, guessed: Map<string, string>, early: Promise<Map<string, Repo>>): Promise<Map<string, Repo>> {
  const redo = new Map([...samples].filter(([repo, at]) => guessed.get(repo) !== at));
  const kept = [...(await early)].filter(([repo]) => samples.get(repo) === guessed.get(repo));
  return new Map([...kept, ...(await repoFacts(git, redo))]);
}

async function repoFacts(git: string, samples: Map<string, string>): Promise<Map<string, Repo>> {
  const facts = await Promise.all([...samples].map(async ([repo, at]) => [repo, await factsAt(git, at)] as const));
  return new Map(facts);
}

async function factsAt(git: string, at: string): Promise<Repo> {
  const [head, origin] = await Promise.all([
    run(git, ["-C", at, "symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]),
    run(git, ["-C", at, "remote", "get-url", "origin"]),
  ]);
  const originHead = head.ok ? head.out.trim() || undefined : undefined;
  const asked = [originHead, "refs/remotes/origin/main", "refs/remotes/origin/master", "refs/heads/main", "refs/heads/master"];
  const listed = await run(git, ["-C", at, "for-each-ref", "--format=%(objecttype) %(refname)", ...asked.filter((ref): ref is string => Boolean(ref))]);
  const present = new Set(listed.out.split("\n").filter((line) => line.startsWith("commit ")).map((line) => line.slice("commit ".length)));
  let main: string;
  try {
    main = pickBase(originHead, origin.ok, (ref) => present.has(ref));
  } catch {
    return { remote: origin.ok };
  }
  return { main, tipsInMain: await tipsInMain(git, at, main), remote: origin.ok };
}

async function tipsInMain(git: string, at: string, main: string): Promise<Set<string> | undefined> {
  const tips = await run(git, ["-C", at, "for-each-ref", "--format=%(objectname)", "--merged", main, "refs/heads/"]);
  return tips.ok ? new Set(tips.out.split("\n").filter(Boolean)) : undefined;
}

async function tree(git: string | undefined, read: Read, repo: Repo | undefined): Promise<Tree> {
  const { known, ...rest } = read;
  const landed = await landedBy(git, read, repo);
  const pr = landed === "no" ? merged.get(key(read)) : undefined;
  return finishing(pr === undefined ? { ...rest, landed } : { ...rest, landed: "github", pr });
}

async function landedBy(git: string | undefined, read: Read, repo: Repo | undefined): Promise<Landed> {
  if (!git) return "unknown";
  if (!read.known) return "forgotten";
  if (!read.head || !repo?.main) return "unknown";
  if (read.branch && repo.tipsInMain) return repo.tipsInMain.has(read.head) ? "history" : "no";
  const ancestor = await run(git, ["-C", read.path, "merge-base", "--is-ancestor", read.head, repo.main]);
  return ancestor.ok ? "history" : "no";
}

function finishing(t: Omit<Tree, "finished">): Tree {
  const landed = t.landed === "history" || t.landed === "github";
  return { ...t, finished: landed && t.dirty === 0 && t.unpushed === 0 && !t.session && !t.parked };
}

function key(t: Pick<Tree, "repo" | "branch" | "head">): string {
  return `${t.repo}\n${t.branch ?? ""}\n${t.head ?? ""}`;
}

export function shortName(ref: string): string {
  return ref.replace(/^refs\/remotes\/origin\//, "").replace(/^refs\/heads\//, "");
}

export async function askMerged(gh: string, at: string, branch: string, head: string, base: string): Promise<number | "none" | "failed"> {
  const args = ["pr", "list", "--head", branch, "--state", "merged", "--json", "number,headRefOid,baseRefName", "--limit", String(mostPrs)];
  try {
    const { stdout } = await exec(gh, args, { cwd: at, encoding: "utf8", timeout: spawnMs });
    return mergedPr(stdout, head, base) ?? "none";
  } catch {
    return "failed";
  }
}

export function mergedPr(json: string, head: string, base: string): number | undefined {
  let rows: unknown;
  try {
    rows = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!Array.isArray(rows)) return undefined;
  for (const row of rows) {
    const pr = row as { number?: unknown; headRefOid?: unknown; baseRefName?: unknown };
    if (typeof pr.number === "number" && pr.headRefOid === head && pr.baseRefName === base) return pr.number;
  }
  return undefined;
}

function inTheWay(tree: Tree): string[] {
  const said: string[] = [];
  if (tree.session) said.push("a session is running in it and will be killed");
  if (tree.parked) said.push("a parked session in it will be dropped");
  if (tree.dirty > 0) said.push(`${tree.dirty} changed ${tree.dirty === 1 ? "file" : "files"} will be discarded`);
  if (tree.unpushed > 0) {
    const named = tree.branch ? `\`${tree.branch}\`` : "it";
    said.push(`${named} has ${tree.unpushed} ${tree.unpushed === 1 ? "commit" : "commits"} not on origin`);
  }
  return said;
}

export function stateWord(t: Tree): string {
  if (t.landed === "forgotten") return "forgotten";
  if (t.finished) return t.pr ? `finished #${t.pr}` : "finished";
  return "clean";
}

export function plainWorktrees(trees: Tree[], at: number): string {
  const held = trees.filter((t) => t.session).length;
  const kept = trees.filter((t) => t.dirty > 0 || t.unpushed > 0).length;
  const finished = trees.filter((t) => t.finished).length;
  const facts = [`${trees.length} worktrees`];
  if (held > 0) facts.push(`${held} with a session in them`);
  if (kept > 0) facts.push(`${kept} holding work`);
  if (finished > 0) facts.push(`${finished} finished`);
  const lines = [`PASSE WORKTREES — ${facts.join(", ")}`, ""];
  for (const t of trees) {
    lines.push(`  ${when(t, at).padStart(6)}  ${t.repo}/${t.name}`);
    lines.push(`          ${says(t)}`);
  }
  return lines.join("\n");
}

function when(t: Tree, at: number): string {
  return t.committedAt ? ago(at - t.committedAt) : "—";
}

function says(t: Tree): string {
  const words = [t.branch ?? "no branch"];
  const blocking = inTheWay(t);
  words.push(blocking.length === 0 ? stateWord(t) : blocking.join(" · "));
  return words.join(" · ");
}
