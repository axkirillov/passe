import assert from "node:assert/strict";

import type { Session } from "./line.ts";
import { sessionsForBackend } from "./pane-server.ts";
import { commands, stopServer, type ServerIo } from "../plugins/tmux/restart.ts";

function session(pid: number, extra: Partial<Session> = {}): Session {
  return { agent: "claude", pid, sessionId: `s-${pid}`, cwd: `/w/${pid}`, worktree: `w${pid}`, address: `w${pid}:@1.%1`, ...extra } as Session;
}

function machine(over: Partial<ServerIo> & { dies?: Set<number>; serverLingers?: boolean; respawned?: boolean } = {}) {
  const alive = new Set<number>();
  const log: string[] = [];
  let server: number | undefined = 99;
  const io: ServerIo = {
    tmux: (args) => {
      log.push(`tmux ${args[0]}`);
      if (server === undefined) throw new Error("no server running");
      if (args[0] === "kill-server") {
        if (!over.serverLingers) server = over.respawned ? 100 : undefined;
        for (const pid of alive) if (!over.dies || over.dies.has(pid)) alive.delete(pid);
        return "";
      }
      return args[0] === "display-message" ? String(server) : "";
    },
    alive: (pid) => alive.has(pid) || pid === server,
    signal: (pid, signal) => {
      log.push(`${signal} ${pid}`);
      if (signal === "SIGKILL") alive.delete(pid);
    },
    sleep: async () => {},
    strand: (sessions) => log.push(`strand ${sessions.map((s) => s.pid).join(",")}`),
    unstrand: (sessions) => log.push(`unstrand ${sessions.map((s) => s.pid).join(",")}`),
    patience: 5,
    ...over,
  };
  return { io, alive, log };
}

{
  const sessions = [session(1), session(2, { address: undefined }), session(3), session(4, { address: "zellij/other" })];
  const taken = sessionsForBackend("tmux", sessions);
  assert.deepEqual(taken.map((s) => s.pid), [1, 3]);
  const { io, alive, log } = machine();
  alive.add(1).add(3);
  const done = await stopServer(taken, io);
  assert.deepEqual(done, { ok: true, taken: ["s-1", "s-3"] });
  assert.deepEqual(log, ["strand 1,3", "SIGCONT 1", "SIGCONT 3", "tmux display-message", "tmux kill-server"]);
  console.log("ok   only sessions in a pane are taken; all can exit even if externally stopped");
}

{
  const { io, alive, log } = machine({ dies: new Set([1]) });
  alive.add(1).add(2);
  const done = await stopServer([session(1), session(2)], io);
  assert.equal(done.ok, true);
  assert.ok(log.includes("SIGKILL 2") && !log.includes("SIGKILL 1"));
  console.log("ok   a session that outlives the server is killed before anything is reopened");
}

{
  const { io, alive } = machine({ dies: new Set(), signal: () => {} });
  alive.add(1);
  const done = await stopServer([session(1)], io);
  assert.equal(done.ok, false);
  assert.match((done as { why: string }).why, /w1 did not stop/);
  console.log("ok   a session that will not die stops the restart before anything is reopened");
}

{
  const { io } = machine({ serverLingers: true });
  const done = await stopServer([session(1)], io);
  assert.equal(done.ok, false);
  assert.match((done as { why: string }).why, /old tmux server did not go away/);
  console.log("ok   nothing is reopened while the old server is still answering");
}

{
  const { io } = machine({ respawned: true });
  const done = await stopServer([session(1)], io);
  assert.deepEqual(done, { ok: true, taken: ["s-1"] });
  console.log("ok   a new server started by a terminal's shell right after the kill does not count as the old one");
}

{
  const { io, log } = machine({ tmux: () => { throw Object.assign(new Error("x"), { stderr: "permission denied" }); } });
  const done = await stopServer([session(1)], io);
  assert.deepEqual(done, { ok: false, why: "tmux would not stop: permission denied" });
  assert.deepEqual(log, ["strand 1", "SIGCONT 1", "unstrand 1"]);
  console.log("ok   a server that will not stop leaves nothing under WAS OPEN");
}

{
  const log: string[] = [];
  let confirmed = false;
  const run = () => commands[0].run({
    taskHome: "",
    openPalette() {},
    startTask: async () => ({}),
    post: update => log.push(update.state),
    confirm: async () => confirmed,
    async paneServer(id) {
      assert.equal(id, "tmux");
      return {
        sessions: [],
        run(args) {
          log.push(args[0]);
          throw new Error("no server");
        },
        markLost: () => log.push("lost"),
        undoLost: () => log.push("undo"),
        refresh: () => log.push("refresh"),
        reopen: async () => { throw new Error("unexpected reopen"); },
      };
    },
  });
  await run();
  assert.deepEqual(log, []);
  confirmed = true;
  await run();
  assert.deepEqual(log, ["running", "lost", "display-message", "undo", "refresh", "attention"]);
}
