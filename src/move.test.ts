import "./fixture-harness-host.ts";
import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sessionNameFor } from "./multiplexer.ts";
import type { Session } from "./line.ts";
import type { Runtime } from "./lifecycle.ts";
import { harnessOf, type TaskChoice } from "./agent.ts";
import { models, pickFlags } from "./models.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "continuation-move-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
const { movable, moveTo } = await import("./move.ts");
const { saveMessage } = await import("./continuation.ts");
const { transcriptFile } = await import("../plugins/claude/transcript.ts");
const { specIn } = await import("./fixture-pane-command.ts");
const argvOf = (call: readonly string[]) => specIn(call.at(-1)!)!.argv;
const { astraSpec } = await import("./fixture-pi-astra.ts");
const astra = astraSpec()!;
const { movesWaiting, wantMove } = await import("./border.ts");
const session = { agent: "claude", sessionId: "source", context: 199_999, worktree: "task", address: "a-task:@1.%1" } as Session;

try {
  assert.equal((await moveTo(session, "claude")).ok, false);
  assert.equal((await moveTo({ ...session, agent: "pi" }, "pi")).ok, false);

  assert.equal(movable({ ...session, agent: "pi" }, { model: "sol", effort: "medium" }), undefined);
  assert.equal(wantMove(session, { model: "fable", effort: "high" }).kind, "wait");
  assert.equal(wantMove({ ...session, moving: { model: "fable", effort: "high" } }, { model: "fable", effort: "high" }).kind, "cancel");
  assert.equal(movable(session, "pi"), undefined);
  assert.equal(movable(session, "astra"), undefined);
  assert.equal((await moveTo({ ...session, agent: "pi" }, "astra")).ok, false);
  assert.equal((await moveTo({ ...session, address: undefined }, "astra")).ok, false);
  assert.equal(movable({ ...session, agent: "pi" }, "pi"), "this session already uses pi.");
  assert.equal(movable({ ...session, address: undefined }, "pi"), "that session has no pane to move pi into.");
  assert.deepEqual(await moveTo({ ...session, agent: "pi" }, "pi"), {
    ok: false,
    why: "this session already uses pi.",
  });
  saveMessage(session, "Ready now.");
  assert.match((await moveTo({ ...session, address: undefined }, { model: "sol", effort: "medium" } as never) as { why: string }).why, /no pane/);

  const cwd = join(home, "tree");
  mkdirSync(cwd);
  const source = { ...session, cwd, pid: 101, effort: "max", model: "claude-opus-5-5", status: "idle" };
  const transcript = transcriptFile(source.sessionId, cwd);
  mkdirSync(dirname(transcript), { recursive: true });
  writeFileSync(transcript, JSON.stringify({ type: "user", message: { role: "user", content: "the task" } }) + "\n");
  const choices: TaskChoice[] = ["pi", "astra", ...models.flatMap(model => model.efforts.map(effort => ({ model: model.id, effort })))];
  for (const target of choices) {
    const successor = { ...source, agent: harnessOf(target), pid: 102, sessionId: "successor", address: `${sessionNameFor(cwd)}:@2.%2` };
    const calls: string[][] = [];
    let launched = false;
    const io: Runtime = {
      validate: cwd => cwd,
      received: () => true,
      cont: () => {},
      inPane: () => "running", backend: () => "tmux", timeout: 0,
      sleep: async () => {},
      sessions: () => launched ? [source, successor] : [source],
      tmux: args => {
        calls.push(args);
        if (args[0] === "has-session") throw new Error("not there");
        if (args[0] === "new-session") {
          launched = true;
          return successor.address;
        }
        return "";
      },
    };
    const waiting = { ...source, request: { onScreen: true } };
    assert.equal(wantMove(waiting, target).kind, "wait");
    const [live] = movesWaiting([{ ...source, moving: target }]);
    assert.equal((await moveTo(live, live.moving!, io)).ok, true);
    const spawn = calls.find(args => args[0] === "new-session")!;
    const flags = typeof target === "object" ? pickFlags(target).join(" ") : `${target === "astra" ? `--model ${astra} ` : ""}--thinking max`;
    assert.equal(argvOf(spawn)[0], harnessOf(target));
    assert.ok(argvOf(spawn).join(" ").includes(flags));
    assert.ok(argvOf(spawn).at(-1)!.includes("Ready now."));
    assert.deepEqual(calls.at(-1), ["kill-pane", "-t", source.address]);
  }
} finally { rmSync(home, { recursive: true, force: true }); }
console.log("move entry points validate sources and carry queued pi model choices and thinking effort through handoff");
