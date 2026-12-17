import { launcher } from "./launch-record.ts";
import type { Session } from "./line.ts";
import { backendOf } from "./multiplexer.ts";
import { tmuxRestarted } from "./record-check.ts";
import { ensureRecord } from "./record-steps.ts";
import { changeState, recordOfHarness } from "./session-record.ts";
import { tmux } from "./tmux.ts";

export const serverRestarted =
  "Passe restarted the tmux server. Every command that was running, in the foreground or in the background, was stopped, and a turn that was in progress was cut off. Start again whatever you still need, then carry on.";

export type ServerIo = {
  tmux(args: string[]): string;
  alive(pid: number): boolean;
  signal(pid: number, signal: NodeJS.Signals): void;
  sleep(): Promise<void>;
  strand(sessions: Session[]): void;
  unstrand(sessions: Session[]): void;
  patience: number;
};

const runtime: ServerIo = {
  tmux,
  alive: (pid) => {
    try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
  },
  signal: (pid, signal) => { try { process.kill(pid, signal); } catch {} },
  sleep: () => new Promise((done) => setTimeout(done, 250)),
  strand: (sessions) => { for (const session of sessions) strandOne(session); },
  unstrand: (sessions) => { for (const session of sessions) unstrandOne(session); },
  patience: 10_000,
};

export type Stopped = { ok: true; taken: string[] } | { ok: false; why: string };

export function inServer(sessions: Session[]): Session[] {
  return sessions.filter((session) => session.address !== undefined && backendOf(session.address) === "tmux");
}

export async function stopServer(sessions: Session[], io: ServerIo = runtime): Promise<Stopped> {
  const taken = inServer(sessions);
  io.strand(taken);
  for (const session of taken) io.signal(session.pid, "SIGCONT");
  let server: number;
  try {
    server = Number(io.tmux(["display-message", "-p", "#{pid}"]));
    io.tmux(["kill-server"]);
  } catch (e) {
    io.unstrand(taken);
    const why = String((e as { stderr?: unknown }).stderr ?? "").trim() || (e instanceof Error ? e.message : String(e));
    return { ok: false, why: `tmux would not stop: ${why}` };
  }
  const left = () => taken.filter((session) => io.alive(session.pid));
  if (!(await settled(left, io))) for (const session of left()) io.signal(session.pid, "SIGKILL");
  if (!(await settled(left, io))) {
    return { ok: false, why: `${left().map((s) => s.worktree).join(", ")} did not stop, so nothing was reopened. They are under WAS OPEN.` };
  }
  if (!(await settled(() => (io.alive(server) ? [server] : []), io))) {
    return { ok: false, why: "the old tmux server did not go away, so nothing was reopened. The sessions are under WAS OPEN." };
  }
  return { ok: true, taken: taken.map((session) => session.sessionId) };
}

async function settled(left: () => unknown[], io: ServerIo): Promise<boolean> {
  const until = Date.now() + io.patience;
  while (left().length > 0) {
    if (Date.now() >= until) return false;
    await io.sleep();
  }
  return true;
}

function strandOne(session: Session): void {
  try {
    const record = ensureRecord(session);
    changeState(record.id, "lost", { cause: tmuxRestarted, by: launcher(), detail: { pid: session.pid } }, { reason: tmuxRestarted, differences: {} });
  } catch (error) {
    process.stderr.write(`passe: session record: could not mark ${session.worktree} as stopped by the tmux restart: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}

function unstrandOne(session: Session): void {
  try {
    const record = recordOfHarness(session.sessionId);
    if (record?.state !== "lost" || record.reason !== tmuxRestarted) return;
    changeState(record.id, "starting", { cause: "the tmux server kept running", by: launcher() }, { reason: undefined });
  } catch (error) {
    process.stderr.write(`passe: session record: could not put ${session.worktree} back: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}
