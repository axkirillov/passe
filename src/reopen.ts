import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { basename, dirname } from "node:path";

import { harnessOf } from "./agent.ts";
import { unarchive } from "./archive.ts";
import { read as archivedRecord } from "./archived.ts";
import { preparedMessage } from "./continuation.ts";
import { binary, firstLine, run } from "./git.ts";
import { openingMessage } from "./handoff-context.ts";
import { flagsCarried, openSession, type Result } from "./lifecycle.ts";
import { pickFlags, type ModelPick } from "./models.ts";
import { dir as logDir } from "./log.ts";
import { requestOf } from "./paths.ts";
import { mainFor, namesOf, usual, type Places } from "./repo-places.ts";
import { parkedPick } from "./rowmenu.ts";
import type { Conversation, HistorySession, TaskHistory } from "./task-history.ts";
import { isWorktree } from "./teardown.ts";
import { branchForWorktree, baseBranch } from "./worktree.ts";
import { announceWorktree } from "./worktree-hooks.ts";

export type Placed = { ok: true; rebuilt: boolean; said: string } | { ok: false; why: string };

export type { Places } from "./repo-places.ts";

export type Unbin = (key: string, choice: ModelPick, launch: typeof openSession) => Promise<Result>;

const fromBin: Unbin = async (key, choice, launch) => {
  const record = archivedRecord(key);
  if (!record) return { ok: false, why: "that conversation is no longer in the bin." };
  return unarchive(record, choice, launch);
};

export async function placeTree(cwd: string, places: Places = usual(), savedBranch?: string): Promise<Placed> {
  const git = binary();
  if (!git) return { ok: false, why: "no git on this machine that passe can find." };
  if (await isWorktree(cwd)) return { ok: true, rebuilt: false, said: "" };
  if (existsSync(cwd)) return { ok: false, why: `${cwd} is there, but it is not a worktree — nothing was put back.` };

  const named = namesOf(cwd, places.root);
  if ("why" in named) return { ok: false, why: named.why };
  const main = await mainFor(git, named.repo, places);
  if ("why" in main) return { ok: false, why: main.why };

  const branch = savedBranch ?? branchForWorktree(named.name);
  if (branch.startsWith("-") || !(await run(git, ["check-ref-format", "refs/heads/" + branch])).ok) {
    return { ok: false, why: "The recorded worktree branch is invalid." };
  }
  if ((await run(git, ["-C", main.path, "remote", "get-url", "origin"])).ok) {
    await run(git, ["-C", main.path, "fetch", "--quiet", "origin"], { GIT_TERMINAL_PROMPT: "0" });
  }
  await run(git, ["-C", main.path, "worktree", "prune"]);

  const has = async (ref: string) => (await run(git, ["-C", main.path, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`])).ok;
  let args: string[];
  let said: string;
  if (await has(`refs/heads/${branch}`)) {
    args = [cwd, branch];
    said = `It is on its old branch \`${branch}\`.`;
  } else if (await has(`refs/remotes/origin/${branch}`)) {
    args = ["--track", "-b", branch, cwd, `origin/${branch}`];
    said = `It is on \`${branch}\`, taken back from origin.`;
  } else {
    let base: string;
    try { base = baseBranch(main.path); }
    catch (e) { return { ok: false, why: `${main.path}: ${e instanceof Error ? e.message : String(e)}` }; }
    args = ["--no-track", "-b", branch, cwd, base];
    said = `Its branch was gone, so \`${branch}\` is new, from \`${shortRef(base)}\`.`;
  }

  try { mkdirSync(dirname(cwd), { recursive: true }); }
  catch (e) { return { ok: false, why: `${dirname(cwd)} could not be made: ${e instanceof Error ? e.message : String(e)}` }; }
  const added = await run(git, ["-C", main.path, "worktree", "add", ...args]);
  if (!added.ok) return { ok: false, why: `git would not put the worktree back: ${firstLine(added.err) || firstLine(added.out)}` };
  announceWorktree({ worktree: cwd, main: main.path, how: "rebuilt" });
  return { ok: true, rebuilt: true, said };
}

function shortRef(ref: string): string {
  return ref.replace(/^refs\/(heads|remotes)\//, "");
}

export function newestTree(history: TaskHistory): { session: HistorySession; cwd: string } | undefined {
  const sessions = [...history.sessions].sort((a, b) => b.startedAt - a.startedAt || b.recordedAt - a.recordedAt);
  for (const session of sessions) {
    const cwd = session.worktrees.at(-1);
    if (cwd) return { session, cwd };
  }
}

export async function reopenTask(history: TaskHistory, choice: ModelPick, places: Places = usual(), launch = openSession, unbin = fromBin): Promise<Result> {
  if (history.sessions.some(session => session.address)) return { ok: false, why: "a conversation in this task is still live — go to it instead." };
  if (history.sessions.some(session => session.archived && !session.binned)) return { ok: false, why: "this task has an archived conversation — restore that one, so its saved work comes back with it." };
  if (history.sessions.some(session => session.schedule)) return { ok: false, why: "this task has a scheduled conversation — wake it instead." };
  const newest = newestTree(history);
  if (!newest) return { ok: false, why: "no conversation in this task recorded a worktree, so there is nowhere to reopen it." };
  const { session, cwd } = newest;
  const closed = binnedIn(history, cwd);
  if (closed?.archived) return unbin(closed.archived, choice, launch);

  const placed = await placeTree(cwd, places, session.branches?.[cwd]);
  if (!placed.ok) return placed;

  const log = logDir(history.id);
  const request = requestOf(history.id);
  const task = existsSync(request) ? request : undefined;
  const transcript = session.transcripts.findLast(path => existsSync(path));
  const said = placed.rebuilt
    ? `This task was finished and its worktree removed; it has just been rebuilt at ${cwd}. ${placed.said}`
    : "This task was finished and has just been reopened.";
  let message: string;
  try {
    message = openingMessage({ kind: "reopen", log, task, transcript, said });
  } catch (e) { return { ok: false, why: `the handoff could not be written: ${e instanceof Error ? e.message : String(e)}` }; }

  const result = await launch({
    cwd,
    agent: harnessOf(choice),
    log,
    previous: { agent: session.agent, sessionId: session.sessionId },
    message,
    flags: pickFlags(choice),
  });
  if (!result.ok) return result;
  const name = basename(cwd);
  return { ok: true, note: placed.rebuilt ? `${name} is back. ${placed.said}` : `${name} is back.` };
}

export async function reopenConversation(history: TaskHistory, who: Conversation, places: Places = usual(), launch = openSession, unbin = fromBin): Promise<Result> {
  const session = history.sessions.find(row => row.agent === who.agent && row.sessionId === who.sessionId);
  if (!session) return { ok: false, why: "that conversation is not in this task." };
  if (session.address) return { ok: false, why: "that conversation is still live — go to it instead." };
  if (session.archived && !session.binned) return { ok: false, why: "that conversation is archived — restore it, so its saved work comes back with it." };
  if (!session.archived && session.state !== "earlier session") return { ok: false, why: `that conversation is ${session.state} — wake it instead.` };
  const cwd = session.worktrees.at(-1);
  if (!cwd) return { ok: false, why: "that conversation recorded no worktree, so there is nowhere to open a new session from it." };
  const sharing = history.sessions.find(row => row.address && row.worktrees.some(tree => physical(tree) === physical(cwd)));
  if (sharing) return { ok: false, why: `${basename(cwd)} already has a live session, ${sharing.agent} ${sharing.sessionId.slice(0, 8)} — go to it instead.` };
  if (session.archived) return unbin(session.archived, parkedPick(session), launch);
  const transcript = session.transcripts.findLast(path => existsSync(path));
  if (!transcript) return { ok: false, why: "that conversation's transcript is not on disk any more, so there is nothing to hand off from." };

  const placed = await placeTree(cwd, places, session.branches?.[cwd]);
  if (!placed.ok) return placed;

  const log = logDir(history.id);
  const request = requestOf(history.id);
  const rebuilt = placed.rebuilt ? `This task was finished and its worktree removed; it has just been rebuilt at ${cwd}. ${placed.said}` : undefined;
  let message: string;
  try {
    message = openingMessage({ kind: "reopen", log, task: existsSync(request) ? request : undefined, transcript, note: preparedMessage(session), said: rebuilt });
  } catch (e) { return { ok: false, why: `the handoff could not be written: ${e instanceof Error ? e.message : String(e)}` }; }

  const result = await launch({
    cwd,
    agent: session.agent,
    log,
    previous: { agent: session.agent, sessionId: session.sessionId },
    message,
    flags: flagsCarried(session, session.agent),
  });
  if (!result.ok) return result;
  const went = `${session.agent} ${session.sessionId.slice(0, 8)} goes on in a new session in ${basename(cwd)}.`;
  return { ok: true, note: placed.rebuilt ? `${went} ${placed.said}` : went };
}

function binnedIn(history: TaskHistory, cwd: string): HistorySession | undefined {
  return history.sessions
    .filter(session => session.binned && session.worktrees.some(tree => physical(tree) === physical(cwd)))
    .sort((a, b) => b.startedAt - a.startedAt || b.recordedAt - a.recordedAt)[0];
}

function physical(path: string): string {
  try { return realpathSync(path); } catch { return path; }
}
