import { readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { issueLink, type IssueSource } from "./issue-links.ts";

import { stamped, taskOf } from "./about.ts";
import { claimed, treeOf } from "./log.ts";
import { requestOf, roundDir, roundIds, taskHome } from "./paths.ts";

export type Ticket = { key: string; url: string };
let sources: readonly IssueSource[] = [];

export function useIssueSources(installed: readonly IssueSource[]) {
  sources = installed;
  forgetTickets();
}

const readAgainMs = 60_000;

type Entry = { ticket?: Ticket; readAt: number };

const known = new Map<string, Entry>();
let roots = new Map<string, string>();

export function ticketOf(cwd: string): Ticket | undefined {
  return known.get(roots.get(cwd) ?? cwd)?.ticket;
}

export function forgetTickets(): void {
  roots.clear();
  known.clear();
}

export function reticket(cwds: Iterable<string>, now = Date.now()): void {
  roots = new Map([...new Set(cwds)].map(cwd => [cwd, taskOf(cwd)]));
  const worktrees = new Set(roots.values());
  for (const gone of [...known.keys()].filter((w) => !worktrees.has(w))) known.delete(gone);

  const due = [...worktrees].filter((w) => {
    const had = known.get(w);
    return !had || now - had.readAt >= readAgainMs;
  });
  if (due.length === 0) return;

  let rounds: Map<string, string> | undefined;
  for (const worktree of due) {
    const id = claimed(worktree) ?? (rounds ??= roundsByTree()).get(worktree);
    known.set(worktree, { ticket: id ? ticketIn(id) : undefined, readAt: now });
  }
}

export function ticketIn(id: string): Ticket | undefined {
  const link = issueLink(sources, taskHome(), read(requestOf(id)));
  return link && { key: link.label, url: link.url };
}

type Binding = { version: string; tree?: string };
let bindings = new Map<string, Binding>();

function roundsByTree(): Map<string, string> {
  const out = new Map<string, string>();
  const seen = new Map<string, Binding>();
  for (const id of roundIds().filter(stamped).sort().reverse()) {
    const binding = bindingOf(id);
    if (!binding?.tree) continue;
    seen.set(id, binding);
    const tree = physical(binding.tree);
    if (tree && !out.has(tree)) out.set(tree, id);
  }
  bindings = seen;
  return out;
}

function bindingOf(id: string): Binding | undefined {
  try {
    const { ino, mtimeMs, size } = statSync(join(roundDir(id), "worktree"));
    const version = `${ino}:${mtimeMs}:${size}`;
    const had = bindings.get(id);
    return had?.version === version ? had : { version, tree: treeOf(id) };
  } catch {
    return undefined;
  }
}

function physical(path: string | undefined): string | undefined {
  if (!path) return undefined;
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function read(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
