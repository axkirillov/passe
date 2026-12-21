import { execFileSync, spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "onscreen-proof-"));
const queue = join(home, "queue");
const sessions = join(home, "sessions");
const piSessions = join(home, "pi-sessions");
for (const dir of [queue, sessions, piSessions, join(home, "task")]) mkdirSync(dir, { recursive: true });
process.env.RELAY_QUEUE_DIR = queue;

const sessionId = "11111111-2222-4333-8444-555555555555";
const cwd = "/Users/nobody/development/worktrees/proofrepo/prooftree";
const url = "http://127.0.0.1:9/";
const transcript = join(piSessions, "proof.jsonl");
writeFileSync(
  transcript,
  [
    { type: "session", version: 3, id: sessionId, timestamp: new Date().toISOString(), cwd },
    { type: "session_info", id: "name", parentId: null, timestamp: new Date().toISOString(), name: "proof" },
  ].map((row) => JSON.stringify(row)).join("\n") + "\n",
);

const marker = join(home, "relay", "dist", "relay.js");
mkdirSync(join(home, "relay", "dist"), { recursive: true });
writeFileSync(marker, "setTimeout(() => {}, 1e9);\n");

const session = spawn(
  process.execPath,
  [
    "-e",
    `require("node:child_process").spawn(process.execPath,[${JSON.stringify(marker)}],{stdio:"ignore"});setTimeout(()=>{},1e9)`,
    "--",
    "+PiResume",
    transcript,
  ],
  { argv0: "pi", detached: true, stdio: "ignore" },
);

await new Promise((wake) => setTimeout(wake, 900));

const tmux = join(home, "tmux");
writeFileSync(tmux, `#!/bin/sh\nprintf '%s\\n' '${sessionId}:@1.%1\t${session.pid}\t${cwd}\t${Math.floor(Date.now() / 1000)}'\n`);
chmodSync(tmux, 0o755);
process.env.PASSE_TMUX = tmux;

const ps = execFileSync("/bin/ps", ["-Ao", "pid=,ppid=,args="], { encoding: "utf8" });
let relayPid: number | undefined;
for (const row of ps.split("\n")) {
  const m = /^\s*(\d+)\s+(\d+)\s?(.*)$/.exec(row);
  if (m && Number(m[2]) === session.pid && m[3].includes("relay/dist/relay.js")) relayPid = Number(m[1]);
}
if (relayPid === undefined) {
  console.log("FAIL the proof never got a relay child under the pi session");
  done(1);
}

const at = Date.now();
const entry = `${at}-${relayPid}.json`;
writeFileSync(
  join(queue, entry),
  JSON.stringify({
    pid: relayPid,
    id: "20260909-120000-the-proof",
    source: join(cwd, "no-uuid-anywhere.md"),
    since: at,
    task: cwd,
    url,
  }),
);

const { scan } = await import("./line.ts");

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

const row = (showing: string | null) =>
  scan(showing).sessions.find((candidate) => candidate.sessionId === sessionId);

const off = row(null);
check("the pi row has a relay window", off?.request !== undefined, true);
check("and the document is named", off?.request?.document, "the-proof");
check("the queue entry comes back with the row", off?.request?.queued, entry);
check("with nothing showing, the row is not on screen", off?.request?.onScreen, false);
check("and its detail says only that a document waits", off?.detail, "request · the-proof");

const on = row(url);
check("with its own document showing, the pi row is on screen", on?.request?.onScreen, true);
check("showing a document leaves the session order alone", scan(url).sessions.map(s => s.sessionId), scan().sessions.map(s => s.sessionId));
check("its detail is unchanged because the highlight carries the state", on?.detail, "request · the-proof");

const other = row("http://127.0.0.1:10/");
check("another document showing leaves it off screen", other?.request?.onScreen, false);

done(fails === 0 ? 0 : 1);

function done(code: number): never {
  try {
    process.kill(-session.pid!, "SIGKILL");
  } catch {}
  try {
    rmSync(home, { recursive: true, force: true });
  } catch {}
  process.exit(code);
}
