import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-harness-host.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sessionNameFor } from "./multiplexer.ts";
import type { Agent, Session } from "./line.ts";
import type { Runtime } from "./lifecycle.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "continuation-lifecycle-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
const { remindToHandOff } = await import("./handoff-watch.ts");
const { handoffRequest } = await import("./handoff-plugins.ts");
const { messagePath, saveMessage } = await import("./continuation.ts");
const { handoffSession, receivedPrompt } = await import("./lifecycle.ts");
const other = (agent: Agent): Agent => agent === "claude" ? "pi" : "claude";
const { piSessionsDir } = await import("../plugins/pi/paths.ts");
const { transcriptFile } = await import("../plugins/claude/transcript.ts");
const { specIn } = await import("./fixture-pane-command.ts");
const argvOf = (call: readonly string[]) => specIn(call.at(-1)!)!.argv;
let pid = 900;

function transcript(row: Session, prompt: string): string {
  const path = row.agent === "claude" ? transcriptFile(row.sessionId, row.cwd) : join(piSessionsDir(), "test", row.sessionId + ".jsonl");
  mkdirSync(dirname(path), { recursive: true });
  const entries = [
    ...(row.agent === "pi" ? [{ type: "session", id: row.sessionId, cwd: row.cwd }] : []),
    { type: row.agent === "pi" ? "message" : "user", message: { role: "user", content: prompt } },
    { type: row.agent === "pi" ? "message" : "assistant", message: { role: "assistant", content: [{ type: "text", text: "DO NOT CARRY THIS TURN" }] } },
  ];
  writeFileSync(path, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  return path;
}

try {
  for (const agent of ["claude", "pi"] as Agent[]) {
    for (const switchAgents of [false, true]) {
      for (const ready of [false, true]) {
        const id = `${agent}-${switchAgents}-${ready}`;
        const cwd = join(home, id);
        mkdirSync(cwd);
        writeFileSync(join(cwd, ".git"), "gitdir: /somewhere/.git/worktrees/tree\n");
        const source = { agent, pid: pid++, sessionId: id, cwd, worktree: id, address: `${sessionNameFor(cwd)}:@1.%1`, status: "busy", context: 200_000 } as Session;
        const next = { ...source, pid: pid++, sessionId: `${id}-next`, agent: switchAgents ? other(agent) : agent, address: `${sessionNameFor(cwd)}:@2.%2` };
        const original = transcript(source, "the task");
        const sessions = [source];
        const calls: string[][] = [];
        let prompt = "";
        const io: Runtime = {
          validate: (cwd) => cwd, inPane: () => "running", backend: () => "tmux", timeout: 0, sleep: async () => {}, cont: () => {}, sessions: () => sessions,
          received: (row, text) => ready && receivedPrompt(row, text),
          tmux(args) {
            calls.push(args);
            if (args[0] === "has-session") throw new Error("not there");
            if (args[0] === "new-session") {
              prompt = argvOf(args).at(-1)!;
              transcript(next, prompt);
              sessions.push(next);
              return next.address!;
            }
            return "";
          },
        };
        const requests: string[] = [];
        const send = async (_session: Session, text: string) => { requests.push(text); return { ok: true as const }; };
        await remindToHandOff(source, send);
        assert.deepEqual(requests, [handoffRequest()]);
        assert.deepEqual(calls, []);
        const message = `Continue the work for ${id}.\n`;
        saveMessage(source, message);
        const result = await handoffSession(source, { agent: switchAgents ? other(agent) : agent }, io);
        assert.equal(result.ok, ready, JSON.stringify(result));
        assert.equal(calls.some((args) => args[0] === "kill-pane"), ready);
        assert.equal(calls.filter((args) => args[0] === "new-session").length, 1);
        assert.equal(requests.length, 1);
        assert.ok(prompt.includes(message.trim()));
        assert.match(prompt, /Your log is .*$/);
        assert.doesNotMatch(prompt, /Last agent turn|DO NOT CARRY THIS TURN/);
        const list = JSON.parse(prompt.match(/Prior sessions transcript list \(oldest→newest\): ("(?:\\.|[^"\\])*")/)![1]);
        assert.deepEqual(JSON.parse(readFileSync(list, "utf8")), [original]);
        assert.ok(existsSync(original));
        assert.equal(readFileSync(messagePath(source), "utf8"), message);
      }
    }
  }

  const picked = { agent: "claude" as const, sessionId: "picked" };
  assert.throws(() => saveMessage(picked, "  \n"), /empty/);
} finally { rmSync(home, { recursive: true, force: true }); }
console.log("Claude/pi same/cross-harness handoffs carry saved messages and preserve sources on failure");
