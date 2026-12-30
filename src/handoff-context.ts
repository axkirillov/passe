import { workflowsInUse } from "./workflows-use.ts";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bodyOf } from "./front-matter.ts";
import { conversationFile } from "./conversation.ts";
import type { NewSession, NewSessionKind } from "./plugin-api.ts";
import { loadHandoff, loadLog, sessionPluginContext } from "./handoff-plugins.ts";
import { idOf } from "./log.ts";
import { artifactsDir, roundDir, taskHome } from "./paths.ts";
import { pluginsDir } from "./plugins.ts";
import { memberships, type Membership } from "./task-history.ts";

export function transcriptChain(taskId: string | undefined, current?: string): string[] {
  const recorded = taskId ? memberships(taskId).sessions : [];
  const ordered = [...recorded].sort((a, b) => a.startedAt - b.startedAt).flatMap(savedTranscripts);
  const chain = [...new Set(ordered.filter((path) => path !== current))];
  return current ? [...chain, current] : chain;
}

function savedTranscripts(session: Membership): string[] {
  const { agent, sessionId, transcripts, worktrees } = session;
  return transcripts.map((path) => existsSync(path) ? path
    : worktrees.map((cwd) => conversationFile(agent, sessionId, cwd)).find((file) => file && existsSync(file)) ?? path);
}

export function transcriptList(taskId: string | undefined, current?: string): string | undefined {
  const chain = transcriptChain(taskId, current);
  if (!chain.length) return undefined;
  const directory = join(taskHome(), "handoff-context");
  mkdirSync(directory, { recursive: true });
  const path = join(mkdtempSync(join(directory, "handoff-")), "transcripts.json");
  writeFileSync(path, JSON.stringify(chain, null, 2) + "\n");
  return path;
}

export type Opening = {
  kind: NewSessionKind;
  log?: string;
  task?: string;
  transcript?: string;
  note?: string;
  said?: string;
  unread?: string;
};

export function openingMessage(opening: Opening, dir = pluginsDir()): string {
  const passe = sessionPluginContext();
  const id = opening.log ? idOf(opening.log) ?? undefined : undefined;
  const handoff = loadHandoff(dir);
  const log = loadLog(dir);
  const transcripts = transcriptList(id, opening.transcript);
  const session: NewSession = {
    kind: opening.kind,
    ...(opening.task && { task: opening.task }),
    ...(transcripts && { transcripts }),
    workflow: inWorkflow(id),
    ...(opening.note !== undefined && { note: opening.note }),
    ...(opening.said && { said: opening.said }),
    ...(opening.unread !== undefined && { unread: opening.unread }),
  };
  const head = handoff ? handoff.prompt(session, passe) : withoutHandoff(opening);
  const pointer = log && opening.log && id ? log.prompt({ dir: opening.log, artifacts: artifactsDir(id) }, passe) : "";
  return [head, pointer].map((part) => part.trim()).filter(Boolean).join("\n\n");
}

function withoutHandoff(opening: Opening): string {
  const parts = [opening.note ?? requestText(opening.task), opening.said, opening.unread];
  return parts.filter((part): part is string => !!part?.trim()).join("\n\n");
}

function requestText(task: string | undefined): string | undefined {
  if (!task) return undefined;
  try { return bodyOf(readFileSync(task, "utf8")); }
  catch { return undefined; }
}

function inWorkflow(id: string | undefined): boolean {
  return !!id && !!workflowsInUse()?.workflows.definition(roundDir(id));
}
