import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { stamped, taskOf } from "./about.ts";
import { claimed, treeOf } from "./log.ts";
import { requestOf, roundIds, taskHome } from "./paths.ts";
import { ticketOfRequest, type Ticket } from "./ticket-text.ts";

export { ticketOfRequest, type Ticket } from "./ticket-text.ts";

export function configuredJiraSite(): string | undefined {
  const home = taskHome();
  const plugin = readJson(join(home, "plugins", "jira-inbox", "plugin.json")) as { site?: unknown } | undefined;
  const fromPlugin = nonEmptyString(plugin?.site);
  if (fromPlugin) return fromPlugin;
  const legacy = readJson(join(home, "passe.json")) as { jira?: { site?: unknown } } | undefined;
  return nonEmptyString(legacy?.jira?.site);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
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
  return ticketOfRequest(read(requestOf(id)), configuredJiraSite());
}

function roundsByTree(): Map<string, string> {
  const out = new Map<string, string>();
  for (const id of roundIds().filter(stamped).sort().reverse()) {
    const tree = physical(treeOf(id));
    if (tree && !out.has(tree)) out.set(tree, id);
  }
  return out;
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
