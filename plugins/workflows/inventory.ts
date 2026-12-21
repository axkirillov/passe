import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkflowSessionRecord as SessionRecord } from "passe/plugin-api";
import { host } from "./host.ts";
import { runs, type Run } from "./workflow-run.ts";

function request(run: Run): string | undefined {
  try { return readFileSync(host.requestOf(run.id), "utf8").trim(); }
  catch { return undefined; }
}

export function replaces(failed: Run, other: Run, original = request(failed)): boolean {
  return !!original && other.status === "completed" && !other.pending && !other.retiring &&
    other.name === failed.name && host.stamped(other.id) && other.id.slice(0, 15) > failed.id.slice(0, 15) &&
    Array.isArray(other.completed) && other.phases.some(p => other.completed.includes(p.name) && !other.skipped?.includes(p.name)) &&
    request(other) === original;
}

export function inventory(names: string[]) {
  const workflows = runs(names);
  const replacements: Record<string, string> = {};
  for (const run of workflows) {
    if (run.status !== "blocked" || run.index !== 0 || !run.pending?.target || run.pending.ready || run.pending.index !== 0 ||
        !existsSync(join(run.round, "failed.md")) || existsSync(join(run.round, "worktree"))) continue;
    const original = request(run);
    if (!original) continue;
    for (const other of workflows) {
      if (other.id > (replacements[run.id] ?? "") && replaces(run, other, original)) replacements[run.id] = other.id;
    }
  }
  const resumable = exitedOwners(workflows);
  return {
    workflows,
    ...(Object.keys(replacements).length ? { replacements } : {}), ...(Object.keys(resumable).length ? { resumable } : {}),
  };
}

export function exitedOwners(workflows: readonly Run[], records: () => readonly SessionRecord[] = host.allRecords): Record<string, string> {
  const orphaned = workflows.filter(run => run.status === "blocked" && run.orphaned !== undefined);
  if (!orphaned.length) return {};
  let known: readonly SessionRecord[];
  try { known = records(); } catch { return {}; }
  const resumable: Record<string, string> = {};
  for (const run of orphaned) {
    const owner = exitedOwner(run, known);
    if (owner) resumable[run.id] = owner.id;
  }
  return resumable;
}

export function exitedOwner(run: Run, records: readonly SessionRecord[]): SessionRecord | undefined {
  const owner = run.owner;
  if (run.status !== "blocked" || run.orphaned === undefined || !owner?.address || run.pending || run.retiring) return undefined;
  const last = host.recordsAt(owner.cwd, records).at(-1);
  if (!last || last.harnessId !== owner.sessionId || last.agent !== owner.agent || last.run.pane !== owner.address) return undefined;
  return host.exitConfirmed(last) ? last : undefined;
}
