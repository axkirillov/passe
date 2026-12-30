import { harnesses } from "./harness-plugins.ts";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

import { slug, taskOf } from "./about.ts";
import { cardServer } from "./card-wake.ts";
import { askOf } from "./ask.ts";
import type { Session } from "./line.ts";
import { binary, firstLine, runGit } from "./git.ts";
import { allRequests as queue, type Waiting } from "./user-queue.ts";
import { forget as forgetParked, pendingRequest, read as readParked, sameOwner, type Parked } from "./parked.ts";
import { binary as ghBinary } from "./prs.ts";
import { hostDetail, inspectHostAsync, isHost, stopHostAsync, type HostState } from "./session-host.ts";
import { killSession } from "./multiplexer.ts";
import { reapNow, reapOnceGone, snapshotPane, strandedNow } from "./reap.ts";
import { harnessOfRecord } from "./session-record.ts";
import { stamp } from "./torn.ts";
import { baseBranch, hasOrigin } from "./worktree.ts";
import { askMerged, shortName } from "./worktrees.ts";

export type Tree = {
  worktree: string;
  branch?: string;
  dirty: number;
  unpushed?: number;
  refuse?: string;
};

export type Torn = { ok: true; note?: string } | { ok: false; why: string };

export type Closed = { ok: true; note: string; exit?: HostState } | { ok: false; why: string };

export type CloseNoted = (session: Session, request: Parked) => { ok: boolean; why?: string; exit?: HostState } | Promise<{ ok: boolean; why?: string; exit?: HostState }>;

export type Said = (step: string) => void;

export async function readTree(session: Session): Promise<Tree> {
  return readTreeAt(session.cwd);
}

export async function readTreeAt(worktree: string): Promise<Tree> {
  const git = binary();
  if (!git) return { worktree, dirty: 0, refuse: "no git on this machine that passe can find." };
  if (!existsSync(worktree)) return { worktree, dirty: 0, refuse: "that directory is not there any more." };

  const dirs = await runGit(git, worktree, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"]);
  if (!dirs.ok) return { worktree, dirty: 0, refuse: "git does not know this directory, so there is no worktree to remove." };
  const [own, common] = dirs.out.trim().split("\n");
  if (!own || !common) return { worktree, dirty: 0, refuse: "git would not say where this worktree's repository is." };
  if (own === common) return { worktree, dirty: 0, refuse: "this is the main checkout, not a worktree — there is nothing to remove." };

  const status = await runGit(git, worktree, ["status", "--porcelain"]);
  const branch = (await runGit(git, worktree, ["symbolic-ref", "--quiet", "--short", "HEAD"])).out.trim();
  const ahead = await runGit(git, worktree, ["rev-list", "--count", "@{upstream}..HEAD"]);

  return {
    worktree,
    branch: branch || undefined,
    dirty: status.out.split("\n").filter((l) => l.trim().length > 0).length,
    unpushed: ahead.ok ? Number(ahead.out.trim()) || 0 : undefined,
  };
}

export async function isWorktree(cwd: string): Promise<boolean> {
  const git = binary();
  if (!git || !existsSync(cwd)) return false;
  const dirs = await runGit(git, cwd, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"]);
  if (!dirs.ok) return false;
  const [own, common] = dirs.out.trim().split("\n");
  return Boolean(own && common && own !== common);
}

export async function tearDown(session: Session, discard = false, said: Said = () => {}): Promise<Torn> {
  return removeTree(session.cwd, session, discard, false, false, said);
}

const removing = new Set<string>();

export async function removeTree(
  worktree: string,
  session: Session | undefined,
  discard: boolean | (() => Promise<string | undefined>),
  leaveBranch = false,
  landed = false,
  said: Said = () => {},
): Promise<Torn> {
  const task = taskOf(worktree);
  if (removing.has(task)) return { ok: false, why: "Cleanup is already running for this worktree." };
  removing.add(task);
  try {
    return await removeUnlocked(worktree, session, discard, leaveBranch, landed, said);
  } finally {
    removing.delete(task);
  }
}

async function removeUnlocked(
  worktree: string,
  session: Session | undefined,
  discard: boolean | (() => Promise<string | undefined>),
  leaveBranch = false,
  landed = false,
  said: Said = () => {},
): Promise<Torn> {
  const git = binary();
  if (!git) return { ok: false, why: "no git on this machine that passe can find." };

  said("reading the worktree");
  const tree = await readTreeAt(worktree);
  if (tree.refuse) return { ok: false, why: tree.refuse };

  const common = (
    await runGit(git, tree.worktree, ["rev-parse", "--path-format=absolute", "--git-common-dir"])
  ).out.trim();
  const task = taskOf(tree.worktree);
  const main = common ? dirname(common) : "";
  if (!main || !existsSync(main)) return { ok: false, why: `the main checkout for ${tree.worktree} could not be found.` };

  if (discard === true) {
    said("discarding its changes");
    const reset = await runGit(git, tree.worktree, ["reset", "--hard", "HEAD"]);
    if (!reset.ok) return { ok: false, why: firstLine(reset.err) || `${tree.worktree} could not be reset.` };
    const cleaned = await runGit(git, tree.worktree, ["clean", "-fd"]);
    if (!cleaned.ok) return { ok: false, why: firstLine(cleaned.err) || `${tree.worktree} could not be cleaned.` };
  }

  const stranded = discard || tree.dirty === 0 ? await strandedNow(tree.worktree) : [];
  if (stranded.length) {
    said("stopping what was left running in it");
    await reapNow(stranded);
  }

  if (typeof discard === "function") {
    const why = await discard();
    if (why) return { ok: false, why };
  }
  said("removing the worktree");
  const removed = await runGit(git, main, ["worktree", "remove", ...(typeof discard === "function" ? ["--force"] : []), tree.worktree]);
  if (!removed.ok) {
    return { ok: false, why: firstLine(removed.err) || `${tree.worktree} could not be removed.` };
  }

  stamp(task, Date.now());
  dropParked(slug(task));
  for (const plugin of harnesses().values()) plugin.dropProjectLink?.(tree.worktree);
  const left = leaveBranch ? [] : [await dropBranch(git, main, tree.branch, landed, said)];

  if (!closeRequests(tree.worktree, task, session)) left.push("its request window would not close");

  if (session) said("closing the session");
  if (session && !end(session)) {
    left.push("the session in it would not close and is still running where it was");
  }

  const kept = left.filter((clause): clause is string => Boolean(clause));
  return { ok: true, note: kept.length ? `the worktree is gone; ${kept.join("; ")}.` : undefined };
}

const wouldNotClose = (session: Session) => `the session in ${session.worktree} would not close and is still running where it was`;

export function closeSession(session: Session, keep?: number): Closed {
  if (!end(session, keep)) return { ok: false, why: `${wouldNotClose(session)}.` };
  return { ok: true, note: `Closed ${session.worktree}.` };
}

export async function closeNoted(session: Session, request: Parked): Promise<Closed> {
  const still = pendingRequest(request);
  if (!still || still.notedAt === undefined || !sameOwner(session, still)) {
    return { ok: false, why: "the request to end it changed before it was closed" };
  }
  if (!session.address || !isHost(session.address)) return closeSession(session, cardServer(still));
  let refused: string | undefined;
  const ended = await stopHostAsync(session.address).catch(error => {
    refused = error instanceof Error ? error.message : String(error);
    return false;
  });
  const exit = await inspectHostAsync(session.address);
  if (!ended) return { ok: false, why: `${wouldNotClose(session)} (${refused ?? hostDetail(exit)}).` };
  harnesses().get(session.agent)?.forget?.(session);
  return { ok: true, note: `Closed ${session.worktree}.`, exit };
}

async function dropBranch(
  git: string,
  main: string,
  branch: string | undefined,
  landed: boolean,
  said: Said,
): Promise<string | undefined> {
  if (!branch || branch === "main" || branch === "master") return undefined;

  said(`deleting the branch ${branch}`);
  if (!landed && !(await inBase(git, main, branch)) && !(await mergedOnGitHub(git, main, branch))) return `\`${branch}\` was kept — git does not see it as merged`;
  const deleted = await runGit(git, main, ["branch", "-D", branch]);
  if (!deleted.ok) return `\`${branch}\` was kept — ${firstLine(deleted.err) || "git would not delete it"}`;

  said(`looking for origin/${branch}`);
  const onRemote = await runGit(git, main, ["ls-remote", "--exit-code", "--heads", "origin", branch]);
  if (!onRemote.ok) return undefined;
  said(`deleting origin/${branch}`);
  const pushed = await runGit(git, main, ["push", "origin", "--delete", branch]);
  return pushed.ok ? undefined : `the local branch went with it but \`origin/${branch}\` survives`;
}

async function inBase(git: string, main: string, branch: string): Promise<boolean> {
  let base: string;
  try {
    base = baseBranch(main);
  } catch {
    return false;
  }
  return (await runGit(git, main, ["merge-base", "--is-ancestor", `refs/heads/${branch}`, base])).ok;
}

async function mergedOnGitHub(git: string, main: string, branch: string): Promise<boolean> {
  const gh = ghBinary();
  if (!gh || !hasOrigin(main)) return false;
  let base: string;
  try {
    base = baseBranch(main);
  } catch {
    return false;
  }
  const tip = await runGit(git, main, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
  if (!tip.ok) return false;
  return typeof (await askMerged(gh, main, branch, tip.out.trim(), shortName(base))) === "number";
}

function dropParked(key: string): void {
  if (readParked(key)?.mode === "park") forgetParked(key);
}

function end(session: Session, keep?: number): boolean {
  if (!session.address && (session.host || isHost(session.pane))) return false;
  const ended = session.address ? endPane(session.address, session.pid, keep) : signal(session.pid);
  if (ended) harnesses().get(session.agent)?.forget?.(session);
  return ended;
}

function endPane(address: string, pid: number, keep?: number): boolean {
  if (!isHost(address)) {
    const pane = snapshotPane(pid);
    if (pane && keep) pane.pids = pane.pids.filter(child => child !== keep);
    reapOnceGone(pane);
  }
  return killSession(address);
}

export function closeRequests(
  worktree: string,
  task: string,
  session?: Pick<Session, "sessionId" | "recordId" | "request">,
  keepSource?: string,
): boolean {
  return queue()
    .filter((ticket) => !keepSource || ticket.source !== keepSource)
    .filter((ticket) => ownsRequest(ticket, worktree, task, session))
    .map((ticket) => signal(ticket.pid))
    .every(Boolean);
}

function ownsRequest(
  ticket: Waiting,
  worktree: string,
  task: string,
  session?: Pick<Session, "sessionId" | "recordId" | "request">,
): boolean {
  if (ticket.task === worktree || ticket.task === task) return true;
  if (!session) return false;
  if (askOf(ticket.source)?.sessionId === session.sessionId) return true;
  if (session.recordId && ticket.session === session.recordId) return true;
  if (ticket.session && harnessOfRecord(ticket.session) === session.sessionId) return true;
  if (session.request?.queued && ticket.name === session.request.queued) return true;
  if (session.request?.round && ticket.id === session.request.round) return true;
  return false;
}

function signal(pid: number): boolean {
  try {
    process.kill(pid, "SIGTERM");
    return true;
  } catch {
    return false;
  }
}
