import { harnesses } from "./harness-plugins.ts";
import type { Session } from "./line.ts";
import { reopen, whyNot } from "./restore.ts";
import { isHost } from "./session-host.ts";
import { paneGone } from "./panes.ts";


export type Ended = { ok: true; note: string } | { ok: false; why: string };

const grace = 2_000;

export async function endStray(session: Session): Promise<Ended> {
  if (session.host || isHost(session.pane ?? session.address)) return { ok: false, why: "A session-host run must be stopped through its saved address, not its PID." };
  if (!gone(session.pid)) {
    try {
      process.kill(session.pid, "SIGTERM");
    } catch (e) {
      return { ok: false, why: `${session.worktree} could not be signalled: ${why(e)}` };
    }
    await wait(grace);
  }
  if (!gone(session.pid)) {
    try {
      process.kill(session.pid, "SIGKILL");
    } catch (e) {
      return { ok: false, why: `${session.worktree} would not stop: ${why(e)}` };
    }
    await wait(200);
  }
  if (!gone(session.pid)) {
    return { ok: false, why: `${session.worktree} is still running as pid ${session.pid}.` };
  }

  harnesses().get(session.agent)?.forget?.(session);
  return { ok: true, note: `${session.worktree}'s stray session is gone — its conversation is still on disk.` };
}

function gone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ESRCH";
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

function why(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export type Brought = { ok: true; note: string } | { ok: false; why: string };

export async function reviveStray(session: Session, put = reopen): Promise<Brought> {
  if (!session.pane) {
    return { ok: false, why: `${session.worktree} never had a pane, so there is none to put back.` };
  }
  const missing = paneGone(session.pane);
  if (missing === undefined) {
    return { ok: false, why: `tmux would not say whether ${session.pane} is there, so nothing was stopped.` };
  }
  if (!missing) {
    return { ok: false, why: `${session.worktree} still has ${session.pane} — nothing was stopped.` };
  }

  const nowhere = whyNot(session.cwd);
  if (nowhere) {
    return { ok: false, why: `${session.worktree} cannot come back: ${nowhere} Nothing was stopped.` };
  }

  const ended = await endStray(session);
  if (!ended.ok) return ended;

  const opened = await put({ cwd: session.cwd, sessionId: session.sessionId, agent: session.agent });
  if (!opened.ok) {
    return { ok: false, why: `${session.worktree}'s stray process is gone, but ${lower(opened.why)}` };
  }
  return { ok: true, note: `${session.worktree} is back in a new pane, resuming where it left off.` };
}

function lower(why: string): string {
  return why.charAt(0).toLowerCase() + why.slice(1);
}
