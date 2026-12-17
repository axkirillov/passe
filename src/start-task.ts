import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import { initialTaskPrompt } from "./machine.ts";
import { harnessOf } from "./agent.ts";
import { doneLines, logLines } from "./handoff-context.ts";
import { openSession, type Opened, type OpenRequest } from "./lifecycle.ts";
import { pickFlags, targetPick, type ModelPick } from "./models.ts";
import { sessionOf } from "./multiplexer.ts";
import { claim, dir as logDir } from "./log.ts";
import { requestOf, roundIdOf } from "./paths.ts";
import { rehearsing } from "@axkirillov/relay-contract/paths";
import { acceptTask } from "./task.ts";
import { createRoutedWorktree, scratchRepo } from "./worktree.ts";

export type TaskStart = { request: string; worktree: string; repo?: string; model?: string };
export type Started = { ok: true; worktree: string; dir: string; task: string; pane: string } | { ok: false; why: string };

const worktreeName = /^[a-z0-9][a-z0-9._-]{0,99}$/;

export function taskStartOf(value: unknown): TaskStart | string {
  if (!value || typeof value !== "object") return "startTask needs an object.";
  const { request, worktree, repo, model, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length) return `startTask does not take ${Object.keys(rest).join(", ")}.`;
  if (typeof request !== "string" || !request.trim()) return "startTask needs a request.";
  if (typeof worktree !== "string" || !worktreeName.test(worktree)) return "startTask needs a worktree name of lowercase letters, digits, dots, dashes or underscores.";
  if (repo !== undefined && (typeof repo !== "string" || !isAbsolute(expandHome(repo)))) return "startTask's repo must be an absolute path or start with ~/.";
  if (model !== undefined && (typeof model !== "string" || !model)) return "startTask's model must name an alias or a model in the catalog.";
  return { request, worktree, ...(repo !== undefined && { repo: expandHome(repo as string) }), ...(model !== undefined && { model: model as string }) };
}

function expandHome(path: string): string {
  return path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

export function startPrompt(request: string, log: string): string {
  return [`Read ${request} first; it is the task.`, ...logLines(log), ...doneLines(log)].join(" ");
}

export async function startTask(
  value: unknown,
  io: { root?: string; open?: (request: OpenRequest) => Promise<Opened> } = {},
): Promise<Started> {
  const start = taskStartOf(value);
  if (typeof start === "string") return { ok: false, why: start };
  if (rehearsing() && !io.open) return { ok: false, why: "a round with a private RELAY_QUEUE_DIR does not start a real session." };
  let pick: ModelPick;
  try { pick = targetPick(start.model); }
  catch (e) { return { ok: false, why: e instanceof Error ? e.message : String(e) }; }
  const accepted = acceptTask(start.request, pick, "plugin");
  if (!accepted.ok) return accepted;
  try {
    const id = roundIdOf(accepted.dir);
    const agent = harnessOf(pick);
    const cwd = await createRoutedWorktree(start.repo ?? scratchRepo(), start.worktree, agent, { fresh: true, root: io.root });
    const log = logDir(id);
    claim(cwd, id);
    const opened = await (io.open ?? openSession)({ cwd, agent, log, message: initialTaskPrompt(cwd, startPrompt(requestOf(id), log)), flags: pickFlags(pick) });
    if (!opened.ok) {
      writeFileSync(join(accepted.dir, "failed.md"), `# The session did not start\n\n${opened.why}\n\nThe worktree is kept at \`${cwd}\`.\n`);
      return { ok: false, why: opened.why };
    }
    writeFileSync(join(accepted.dir, "worktree"), cwd + "\n");
    writeFileSync(join(accepted.dir, "session"), sessionOf(opened.session.address!) + "\n");
    return { ok: true, worktree: cwd, dir: accepted.dir, task: id, pane: opened.session.address! };
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    writeFileSync(join(accepted.dir, "failed.md"), `# The session did not start\n\n${why}\n`);
    return { ok: false, why };
  }
}
