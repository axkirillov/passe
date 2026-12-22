import { randomUUID } from "node:crypto";
import type { CommandApi, PluginCommand, Session } from "passe/plugin-api";

const reason = "the tmux server was restarted";
let restarting = false;

export const commands: PluginCommand[] = [{
  id: "restart-tmux",
  name: "Restart tmux Server…",
  says: "move tmux agents onto a new server and keep each conversation",
  run: restart,
}];

async function restart({ paneServer, confirm, post }: CommandApi) {
  if (restarting) return;
  restarting = true;
  try {
    const server = await paneServer("tmux");
    const count = server.sessions.length;
    const sessions = count === 1 ? "1 agent session" : `${count} agent sessions`;
    const detail = `Every tmux session ends now, mid-turn or not. Passe starts a new server and reopens ${sessions} in the same conversation, each told it was restarted. Other tmux sessions are not reopened.`;
    if (!await confirm("Restart the tmux server?", detail, "Restart")) return;
    const id = randomUUID();
    post({ id, state: "running", title: "Restarting tmux", detail: "Stopping the server…" });
    const down = await stopServer(server.sessions, {
      ...runtime,
      tmux: server.run,
      strand: () => server.markLost(reason),
      unstrand: () => server.undoLost(reason, "the tmux server kept running"),
    });
    server.refresh();
    if (!down.ok) return post({ id, state: "attention", title: "tmux was not restarted", detail: down.why, error: "tmux-restart" });
    post({ id, state: "running", title: "Restarting tmux", detail: `Reopening ${sessions}…` });
    const missed = await server.reopen(serverRestarted);
    if (missed.length === 0) post({ id, state: "success", title: "tmux is restarted", detail: `${sessions} reopened.` });
    else post({ id, state: "attention", title: "tmux is restarted", detail: `Not reopened, still under WAS OPEN:\n${missed.join("\n")}`, error: "tmux-restart" });
  } finally {
    restarting = false;
  }
}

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

const runtime = {
  alive: (pid) => {
    try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
  },
  signal: (pid, signal) => { try { process.kill(pid, signal); } catch {} },
  sleep: () => new Promise<void>((done) => setTimeout(done, 250)),
  patience: 10_000,
} satisfies Pick<ServerIo, "alive" | "signal" | "sleep" | "patience">;

export type Stopped = { ok: true; taken: string[] } | { ok: false; why: string };

export async function stopServer(taken: Session[], io: ServerIo): Promise<Stopped> {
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
