import "./fixture-catalog.ts";
import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import type { Bucket, Session } from "./line.ts";

const root = mkdtempSync(join(tmpdir(), "passe-astra-"));
process.env.RELAY_QUEUE_DIR = join(root, "queue");

const { astraSpec, modelFor, modelLine, onAstra, piDefault } = await import("../plugins/pi/astra.ts");
const astra = astraSpec()!;
const { piSessionsDir, piSettingsFile } = await import("../plugins/pi/paths.ts");

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

function session(over: Partial<Session> = {}): Session {
  return {
    agent: "pi",
    pid: 1_234,
    sessionId: "s-1234",
    cwd: "/Users/nobody/repos/worktrees/fixture/w-1234",
    name: "w-1234",
    steps: [],
    worktree: "w-1234",
    status: "idle",
    address: "fixture:@1.%1",
    first: false,
    tooFull: false,
    bucket: "working" as Bucket,
    detail: "fixture",
    ...over,
  };
}

function settings(body: unknown): string {
  const file = join(root, `settings-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(file, typeof body === "string" ? body : JSON.stringify(body));
  return file;
}

function underAgentDir(agent: string | undefined): { settings: string; sessions: string } {
  const had = { queue: process.env.RELAY_QUEUE_DIR, agent: process.env.PI_CODING_AGENT_DIR, named: process.env.PI_CODING_AGENT_SESSION_DIR };
  delete process.env.RELAY_QUEUE_DIR;
  delete process.env.PI_CODING_AGENT_SESSION_DIR;
  if (agent) process.env.PI_CODING_AGENT_DIR = agent;
  else delete process.env.PI_CODING_AGENT_DIR;
  try {
    return { settings: piSettingsFile(), sessions: piSessionsDir() };
  } finally {
    for (const [key, value] of [["RELAY_QUEUE_DIR", had.queue], ["PI_CODING_AGENT_DIR", had.agent], ["PI_CODING_AGENT_SESSION_DIR", had.named]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

check("the model passe sends is Astra on the provider it meters", astra, "openai-codex/gpt-6.2-astra");
check("the line pi is handed is its own slash command", modelLine(astra), "/model openai-codex/gpt-6.2-astra");

check("the codex model id marks a session as on Astra", onAstra("gpt-6.2-astra"), true);
check("so does the provider-qualified spelling, whatever its case", onAstra("OpenAI-Codex/GPT-6.2-Astra"), true);
check("another model does not", onAstra("deepseek-v4-pro"), false);
check("and neither does a session with no model read yet", onAstra(undefined), false);

check("a default is read as provider over model", piDefault(settings({ defaultProvider: "deepseek", defaultModel: "deepseek-v4-pro" })), "deepseek/deepseek-v4-pro");
check("surrounding space is trimmed off both halves", piDefault(settings({ defaultProvider: " deepseek ", defaultModel: " deepseek-v4-pro " })), "deepseek/deepseek-v4-pro");
check("half a default is no default", piDefault(settings({ defaultProvider: "deepseek" })), undefined);
check("a non-string default is no default", piDefault(settings({ defaultProvider: 7, defaultModel: "x" })), undefined);
check("unreadable settings are no default", piDefault(join(root, "absent.json")), undefined);
check("unparseable settings are no default", piDefault(settings("{not json")), undefined);

const pointed = underAgentDir("/Users/nobody/repos/pi");
check("the default is read inside the agent directory, beside the sessions pi writes", pointed.settings, "/Users/nobody/repos/pi/settings.json");
check("which is the same directory those sessions hang off", pointed.sessions, "/Users/nobody/repos/pi/sessions");

const home = underAgentDir(undefined);
check("with no agent directory named it is ~/.pi/agent, beside the sessions there", home.settings, join(homedir(), ".pi", "agent", "settings.json"));
check("and the sessions are still where they were", home.sessions, join(homedir(), ".pi", "agent", "sessions"));

const back = "deepseek/deepseek-v4-pro";

check("a pi row on another model is sent to Astra", modelFor(session({ model: "deepseek-v4-pro" }), back), {
  spec: astra,
  target: "fixture:@1.%1",
});
check("a pi row with no model read yet is sent to Astra", modelFor(session(), back), { spec: astra, target: "fixture:@1.%1" });
check("a pi row already on Astra is sent back to the default", modelFor(session({ model: "gpt-6.2-astra" }), back), {
  spec: back,
  target: "fixture:@1.%1",
});
check(
  "one on Astra with no default recorded is refused rather than guessed at",
  modelFor(session({ model: "gpt-6.2-astra" }), undefined),
  { why: `no default model in ${piSettingsFile()} to send w-1234 back to.` },
);

check("a Claude row is refused", modelFor(session({ agent: "claude" }), back), {
  why: "only a pi session changes model in place.",
});
check("a pi row whose pane has gone is refused", modelFor(session({ address: undefined }), back), {
  why: "w-1234 has no pane to send a model to.",
});

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
