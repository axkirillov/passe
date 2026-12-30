import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { refFor } from "./archived.ts";
import { binary, firstLine, runGit } from "./git.ts";
import { makeFolder } from "./machine.ts";
import { mainFor, namesOf, placesFor, type Places } from "./repo-places.ts";
import { branchForWorktree, baseBranch } from "./worktree.ts";
import { announceWorktree } from "./worktree-hooks.ts";

export type State = {
  main: string;
  branch?: string;
  head: string;
  headRef: string;
  stash?: string;
  stashRef?: string;
  trees?: string;
  fromTip?: true;
  admin?: string;
};

export type Captured = { ok: true; state: State } | { ok: false; why: string };

export type Applied = "clean" | "conflicted" | "failed" | "none";

export type Rebuilt =
  | { ok: true; branch: "kept" | "recreated" | "detached"; applied: Applied; why?: string }
  | { ok: false; why: string };

export async function capture(worktree: string, key: string): Promise<Captured> {
  const snapshot = await readSnapshot(worktree, key);
  if (!snapshot.ok) return snapshot;
  const { main, head, headRef, stashRef, stash } = snapshot.state;
  const git = binary()!;
  const pinned = await runGit(git, main, ["update-ref", headRef, head, ""]);
  if (!pinned.ok) return { ok: false, why: firstLine(pinned.err) || headRef };
  if (stash && stashRef) {
    const held = await runGit(git, main, ["update-ref", stashRef, stash, ""]);
    if (!held.ok) {
      await runGit(git, main, ["update-ref", "-d", headRef, head]);
      return { ok: false, why: firstLine(held.err) || stashRef };
    }
  }
  return snapshot;
}

export async function verifySnapshot(worktree: string, key: string, saved: State): Promise<string | undefined> {
  const current = await readSnapshot(worktree, key);
  if (!current.ok) return current.why;
  const { main, head, branch, trees, admin } = current.state;
  if (admin || main !== saved.main || head !== saved.head || branch !== saved.branch || trees !== saved.trees) {
    return "The worktree changed during shutdown. Its files were kept.";
  }
  const git = binary();
  if (!git) return "Git is unavailable. The checkout was kept.";
  const refs = ["HEAD", saved.headRef, ...(saved.stashRef ? [saved.stashRef] : [])];
  const pinned = await runGit(git, worktree, ["rev-parse", ...refs]);
  if (!pinned.ok || pinned.out.trim() !== [head, head, ...(saved.stash ? [saved.stash] : [])].join("\n")) {
    return "Git could not verify the archive refs. The checkout was kept.";
  }
}

async function readSnapshot(worktree: string, key: string): Promise<Captured> {
  const git = binary();
  if (!git) return { ok: false, why: "no git on this machine that passe can find." };
  if (!existsSync(worktree)) return { ok: false, why: `${worktree} is not there any more.` };

  const dirs = await runGit(git, worktree, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"]);
  if (!dirs.ok) return { ok: false, why: "git does not know this directory, so there is no worktree to archive." };
  const [own, common] = dirs.out.trim().split("\n");
  if (!own || !common) return { ok: false, why: "git would not say where this worktree's repository is." };
  if (own === common) return { ok: false, why: "this is the main checkout, not a worktree — it cannot be archived." };
  const main = dirname(common);
  if (!existsSync(main)) return { ok: false, why: `the main checkout for ${worktree} could not be found.` };

  const headAt = await runGit(git, worktree, ["rev-parse", "HEAD"]);
  if (!headAt.ok || !headAt.out.trim()) {
    return { ok: false, why: `${worktree} has no commit at HEAD, so there is nothing to archive it at.` };
  }
  const head = headAt.out.trim();
  const named = await runGit(git, worktree, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const branch = named.ok ? named.out.trim() || undefined : undefined;

  if (existsSync(join(own, "locked"))) return { ok: false, why: "the worktree is locked; its files and index were left alone." };
  const entries = await runGit(git, worktree, ["ls-files", "--stage", "--others", "--exclude-standard", "-z"]);
  if (!entries.ok) return { ok: false, why: firstLine(entries.err) || "Git could not check for nested repositories." };
  const ignored = await runGit(git, worktree, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"]);
  if (!ignored.ok) return { ok: false, why: firstLine(ignored.err) || "Git could not check for files outside the archive snapshot." };
  const whole = !!ignored.out || existsSync(join(own, "modules")) || existsSync(join(worktree, ".gitmodules")) || entries.out.split("\0").some(entry => entry.startsWith("160000 ") || entry.endsWith("/"));
  if (whole && dirname(own) !== join(common, "worktrees")) return { ok: false, why: "this checkout has a nonstandard registration; it was left alone." };
  const headRef = refFor(key, "head");
  const state = { main, branch, head, headRef };
  if (whole) return { ok: true, state: { ...state, admin: basename(own) } };
  const made = await stashOf(git, worktree, head, branch, key);
  if ("why" in made) return { ok: false, why: made.why };
  if (!made.stash) return { ok: true, state };
  return { ok: true, state: { ...state, ...made, stashRef: refFor(key, "stash") } };
}

export async function captureFromTip(worktree: string, key: string, places?: Places): Promise<Captured> {
  const git = binary();
  if (!git) return { ok: false, why: "no git on this machine that passe can find." };
  let where: Places;
  try { where = places ?? placesFor(worktree); }
  catch (e) { return { ok: false, why: message(e) }; }
  const named = namesOf(worktree, where.root);
  if ("why" in named) return { ok: false, why: named.why };
  const found = await mainFor(git, named.repo, where);
  if ("why" in found) return { ok: false, why: found.why };
  const main = found.path;

  let base: string;
  try { base = baseBranch(main); }
  catch (e) { return { ok: false, why: `${main}: ${message(e)}` }; }

  const tip = await runGit(git, main, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]);
  if (!tip.ok || !tip.out.trim()) {
    return { ok: false, why: `${main} has no commit at ${base}.` };
  }
  const head = tip.out.trim();
  const headRef = refFor(key, "head");
  const pinned = await runGit(git, main, ["update-ref", headRef, head, ""]);
  if (!pinned.ok) return { ok: false, why: firstLine(pinned.err) || `${headRef} could not be written.` };
  return { ok: true, state: { main, head, headRef, branch: branchForWorktree(named.name), fromTip: true } };
}

export async function unpin(main: string, refs: (string | undefined)[], snapshot?: State): Promise<void> {
  const git = binary();
  if (!git) return;
  for (const ref of refs) {
    if (!ref) continue;
    const expected = snapshot && (ref === snapshot.headRef ? snapshot.head : snapshot.stash);
    await runGit(git, main, ["update-ref", "-d", ref, ...(expected ? [expected] : [])]);
  }
}

export async function rebuild(record: {
  cwd: string;
  main: string;
  branch?: string;
  head: string;
  stash?: string;
  stashRef?: string;
  fromTip?: true;
}): Promise<Rebuilt> {
  const git = binary();
  if (!git) return { ok: false, why: "no git on this machine that passe can find." };
  if (existsSync(record.cwd)) return { ok: false, why: `${record.cwd} is occupied again — nothing was put back there.` };
  if (!existsSync(record.main)) return { ok: false, why: `${record.main} is gone, so there is no repository to put the worktree back into.` };

  if (record.fromTip) return rebuildFromTip(git, record);

  const alive = await runGit(git, record.main, ["rev-parse", "--verify", "--quiet", `${record.head}^{commit}`]);
  if (!alive.ok) return { ok: false, why: `the archived commit ${record.head.slice(0, 12)} is no longer in the repository.` };

  await runGit(git, record.main, ["worktree", "prune"]);
  try { mkdirSync(dirname(record.cwd), { recursive: true }); }
  catch (e) { return { ok: false, why: `${dirname(record.cwd)} could not be made: ${message(e)}` }; }

  const plan = await placing(git, record.main, record.cwd, record.branch, record.head);
  if ("why" in plan) return { ok: false, why: plan.why };
  const added = await runGit(git, record.main, ["worktree", "add", ...plan.args]);
  if (!added.ok) {
    return { ok: false, why: `git would not put the worktree back: ${firstLine(added.err) || firstLine(added.out)}` };
  }

  const applied = await applyStash(git, record.cwd, record.stash);
  announceWorktree({ worktree: record.cwd, main: record.main, how: "restored" });
  return {
    ok: true,
    branch: plan.branch,
    applied: applied.applied,
    ...(applied.why ? { why: applied.why } : {}),
  };
}

async function rebuildFromTip(
  git: string,
  record: { cwd: string; main: string; head: string; branch?: string },
): Promise<Rebuilt> {
  if ((await runGit(git, record.main, ["remote", "get-url", "origin"])).ok) {
    await runGit(git, record.main, ["fetch", "--quiet", "origin"], { GIT_TERMINAL_PROMPT: "0" });
  }
  let tip = record.head;
  try {
    const base = baseBranch(record.main);
    const resolved = await runGit(git, record.main, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]);
    if (resolved.ok && resolved.out.trim()) tip = resolved.out.trim();
  } catch {}

  const alive = await runGit(git, record.main, ["rev-parse", "--verify", "--quiet", `${tip}^{commit}`]);
  if (!alive.ok) return { ok: false, why: `the archived commit ${record.head.slice(0, 12)} is no longer in the repository.` };

  await runGit(git, record.main, ["worktree", "prune"]);
  try { makeFolder(dirname(record.cwd)); }
  catch (e) { return { ok: false, why: `${dirname(record.cwd)} could not be made: ${message(e)}` }; }

  const branch = await freshTipBranch(git, record.main, record.branch ?? branchForWorktree(basename(record.cwd)));
  const added = await runGit(git, record.main, ["worktree", "add", "--no-track", "-b", branch, record.cwd, tip]);
  if (!added.ok) {
    return { ok: false, why: `git would not put the worktree back: ${firstLine(added.err) || firstLine(added.out)}` };
  }

  announceWorktree({ worktree: record.cwd, main: record.main, how: "restored" });
  return { ok: true, branch: "recreated", applied: "none" };
}

async function freshTipBranch(git: string, main: string, stem: string): Promise<string> {
  const exists = async (name: string) =>
    (await runGit(git, main, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`])).ok;
  if (!(await exists(stem))) return stem;
  for (let n = 2; n < 100; n++) {
    const next = `${stem}-${n}`;
    if (!(await exists(next))) return next;
  }
  return `${stem}-${Date.now()}`;
}

export async function rebuiltAt(cwd: string, main: string): Promise<boolean> {
  const git = binary();
  if (!git || !existsSync(cwd) || !existsSync(main)) return false;
  const dirs = await runGit(git, cwd, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]);
  const [top, common] = dirs.ok ? dirs.out.trim().split("\n") : [];
  return top === realpathSync(cwd) && common !== undefined && dirname(common) === realpathSync(main);
}

async function placing(
  git: string,
  main: string,
  cwd: string,
  branch: string | undefined,
  head: string,
): Promise<{ args: string[]; branch: "kept" | "recreated" | "detached" } | { why: string }> {
  if (!branch) return { args: ["--detach", cwd, head], branch: "detached" };
  const at = await runGit(git, main, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
  const on = at.out.trim();
  if (!on) return { args: ["-b", branch, cwd, head], branch: "recreated" };
  if (on === head) return { args: [cwd, branch], branch: "kept" };
  return {
    why: `\`${branch}\` exists again and is not at the archived commit ${head.slice(0, 12)}. Delete or rename it, then restore.`,
  };
}

export async function dropBranch(main: string, branch: string | undefined, expected?: string): Promise<string | undefined> {
  if (!branch) return undefined;
  const git = binary();
  if (!git) return "no git on this machine that passe can find.";
  if (expected) {
    const current = await runGit(git, main, ["rev-parse", "--verify", "refs/heads/" + branch]);
    if (!current.ok || current.out.trim() !== expected) return "the branch moved and was kept.";
  }
  const deleted = await runGit(git, main, ["branch", "-D", branch]);
  if (deleted.ok) return undefined;
  return firstLine(deleted.err) || `\`${branch}\` could not be deleted.`;
}

async function applyStash(git: string, cwd: string, stash: string | undefined): Promise<{ applied: Applied; why?: string }> {
  if (!stash) return { applied: "none" };
  const done = await runGit(git, cwd, ["stash", "apply", stash]);
  if (done.ok) return { applied: "clean" };
  const unmerged = await runGit(git, cwd, ["diff", "--name-only", "--diff-filter=U"]);
  if (unmerged.ok && unmerged.out.trim()) {
    return { applied: "conflicted", why: firstLine(done.err) || "the saved changes conflicted." };
  }
  return { applied: "failed", why: firstLine(done.err) || firstLine(done.out) || "the saved changes would not apply." };
}

const identity = ["-c", "user.name=passe", "-c", "user.email=passe@local"];

async function stashOf(
  git: string,
  worktree: string,
  head: string,
  branch: string | undefined,
  key: string,
): Promise<{ stash?: string; trees?: string } | { why: string }> {
  const status = await runGit(git, worktree, ["status", "--porcelain", "--untracked-files=all"]);
  if (!status.ok) return { why: firstLine(status.err) || `${worktree} would not report what it is holding.` };
  if (!status.out.trim()) return {};

  const on = branch ?? "(no branch)";
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "passe-archive-")));
  try {
    const indexTree = await runGit(git, worktree, ["write-tree"]);
    if (!indexTree.ok) return { why: firstLine(indexTree.err) || `${worktree} has an index git would not write out.` };
    const indexCommit = await runGit(git, worktree, [...identity, "commit-tree", indexTree.out.trim(), "-p", head, "-m", `index on ${on}: ${key}`]);
    if (!indexCommit.ok) return { why: firstLine(indexCommit.err) || "the index commit could not be written." };

    const where = await runGit(git, worktree, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
    if (!where.ok || !where.out.trim()) return { why: "git would not say where this worktree's index is." };
    const mine = join(scratch, "index");
    try { copyFileSync(where.out.trim(), mine); }
    catch (e) { return { why: `the index could not be copied: ${message(e)}` }; }

    const staged = await runGit(git, worktree, ["add", "--update"], { GIT_INDEX_FILE: mine });
    if (!staged.ok) return { why: firstLine(staged.err) || "the changed files could not be read into a tree." };
    const workTree = await runGit(git, worktree, ["write-tree"], { GIT_INDEX_FILE: mine });
    if (!workTree.ok) return { why: firstLine(workTree.err) || "the working tree could not be written out." };

    const parents = ["-p", head, "-p", indexCommit.out.trim()];
    const loose = await untracked(git, worktree, scratch, on, key);
    if ("why" in loose) return loose;
    if (loose.commit) parents.push("-p", loose.commit);

    const stash = await runGit(git, worktree, [...identity, "commit-tree", workTree.out.trim(), ...parents, "-m", `On ${on}: passe archived ${key}`]);
    if (!stash.ok) return { why: firstLine(stash.err) || "the stash commit could not be written." };
    return { stash: stash.out.trim(), trees: [indexTree.out, workTree.out, loose.tree].join("/") };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function untracked(
  git: string,
  worktree: string,
  scratch: string,
  on: string,
  key: string,
): Promise<{ commit?: string; tree?: string } | { why: string }> {
  const listed = await runGit(git, worktree, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (!listed.ok) return { why: firstLine(listed.err) || "the untracked files could not be listed." };
  const paths = listed.out.split("\0").filter(Boolean);
  if (paths.length === 0) return {};

  const spec = join(scratch, "untracked");
  const index = join(scratch, "untracked-index");
  try { writeFileSync(spec, paths.join("\0")); }
  catch (e) { return { why: `the untracked file list could not be written: ${message(e)}` }; }

  const added = await runGit(git, worktree, ["add", "--force", `--pathspec-from-file=${spec}`, "--pathspec-file-nul"], { GIT_INDEX_FILE: index });
  if (!added.ok) return { why: firstLine(added.err) || "the untracked files could not be read into a tree." };
  const tree = await runGit(git, worktree, ["write-tree"], { GIT_INDEX_FILE: index });
  if (!tree.ok) return { why: firstLine(tree.err) || "the untracked tree could not be written out." };
  const commit = await runGit(git, worktree, [...identity, "commit-tree", tree.out.trim(), "-m", `untracked files on ${on}: ${key}`]);
  if (!commit.ok) return { why: firstLine(commit.err) || "the untracked commit could not be written." };
  return { commit: commit.out.trim(), tree: tree.out };
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
