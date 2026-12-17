import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";

import { runGit } from "./git.ts";
import { onMachine, placesOn } from "./machine.ts";
import { worktreesRoot } from "./worktree.ts";

export type Places = { root: string; repos: string };

export const usual = (): Places => ({ root: worktreesRoot(), repos: join(homedir(), "development", "repos") });

export function placesFor(cwd: string): Places {
  const at = onMachine(cwd);
  return at ? placesOn(at.machine) : usual();
}

export function namesOf(cwd: string, root: string): { repo: string; name: string } | { why: string } {
  for (const base of rootsOf(root)) {
    const within = relative(base, cwd);
    if (!within || within.startsWith("..") || isAbsolute(within)) continue;
    const parts = within.split("/");
    if (parts.length === 2 && parts[0] && parts[1]) return { repo: parts[0], name: parts[1] };
  }
  return { why: `${cwd} is not a worktree path under ${root}, so passe cannot tell which repository it belongs to.` };
}

function rootsOf(root: string): string[] {
  try {
    const real = realpathSync(root);
    return real === root ? [root] : [root, real];
  } catch { return [root]; }
}

export async function mainFor(git: string, repo: string, places: Places): Promise<{ path: string } | { why: string }> {
  const found = new Set<string>();
  for (const base of rootsOf(places.root)) {
    for (const sibling of children(join(base, repo))) {
      const common = await runGit(git, sibling, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
      if (common.ok) keepMain(found, dirname(common.out.trim()), repo);
    }
  }
  keepMain(found, join(places.repos, repo), repo);
  for (const group of children(places.repos)) keepMain(found, join(group, repo), repo);

  const mains = [...found];
  if (mains.length === 1) return { path: mains[0]! };
  if (mains.length === 0) return { why: `no repository named ${repo} was found under ${places.repos}, so there is nothing to put the worktree back into.` };
  return { why: `more than one repository is named ${repo} (${mains.join(", ")}), so passe will not guess which one to use.` };
}

function keepMain(found: Set<string>, path: string, repo: string): void {
  try {
    if (basename(path) !== repo || !lstatSync(join(path, ".git")).isDirectory()) return;
    found.add(realpathSync(path));
  } catch {}
}

function children(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => join(path, entry.name));
  } catch { return []; }
}
