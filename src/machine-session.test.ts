import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-harness-host.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { installMachineFixture, machineFolders, placesUnder } from "./fixture-machines.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-machine-session-")));
const machine = join(home, "OrbStack", "box");
mkdirSync(join(machine, "home", "me"), { recursive: true });
mkdirSync(join(machine, "etc"));
writeFileSync(join(machine, "etc", "machine-id"), "abc\n");
const jailFiles = join(home, "OrbStack", "jail");
mkdirSync(join(jailFiles, "etc"), { recursive: true });
writeFileSync(join(jailFiles, "etc", "machine-id"), "def\n");
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");
mkdirSync(process.env.RELAY_QUEUE_DIR);
const box = join(home, "box");
writeFileSync(box, `#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const root = ${JSON.stringify(machine)};
const rest = process.argv.slice(2);
if (rest[0] === "printenv" && rest[1] === "HOME") { console.log("/home/me"); process.exit(0); }
const ran = spawnSync(rest[0], rest.slice(1).map((a) => a.startsWith("/") && !a.startsWith("/Users/") ? root + a : a), { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } });
process.stdout.write(ran.stdout.split(root).join(""));
process.stderr.write(ran.stderr.split(root).join(""));
process.exit(ran.status ?? 1);
`, { mode: 0o755 });
writeFileSync(installMachineFixture(join(home, "task")), JSON.stringify({
  local: placesUnder(home),
  machines: {
    box: { ...machineFolders, run: [box], files: machine, shared: ["/Users"], env: { ORBENV: "PASSE_SESSION:PASSE_SESSION_DIR:RELAY_SESSION" } },
    jail: { ...machineFolders, run: [box], files: jailFiles, shared: ["/Users"], launch: ["/usr/local/bin/jail", "--"] },
  },
}));

const { paneCommand } = await import("./agent-launch.ts");
const { agentUnder } = await import("./lifecycle.ts");
const { lineOf, withMachineRecords } = await import("./line.ts");
const { piSessions } = await import("./fixture-pi-sessions.ts");
const { cutOff } = await import("./restarts.ts");
const { transcriptFile } = await import("../plugins/claude/transcript.ts");
const { trustClaude } = await import("../plugins/claude/harness.ts");
const { trustPi } = await import("../plugins/pi/harness.ts");
const { machineSessionAt } = await import("./session-cli.ts");
const { onMac } = await import("./machine.ts");

type Session = import("./line.ts").Session;
type Record_ = import("./line.ts").Record_;

const inBox = (path: string) => onMac("box", path);

try {
  const spec = { argv: ["claude", "--session-id", "abc"], env: { PASSE_TASK_ROUND: "", PASSE_PI_STATE_DIR: "/Users/me/.pi/agent/passe-state" } };
  const machineCommand = paneCommand(spec, inBox("/home/me/w"));
  assert.ok(machineCommand.startsWith(`'exec' '${box}' 'sh' '-c' 'cd "$1" && shift && exec "$@"' 'sh' '/home/me/w' 'env' '-u' 'CLAUDECODE'`), machineCommand);
  assert.match(machineCommand, /'PASSE_PI_STATE_DIR=\/Users\/me\/\.pi\/agent\/passe-state\/machine-box' 'ORBENV=PASSE_SESSION:PASSE_SESSION_DIR:RELAY_SESSION' 'claude' '--session-id' 'abc'$/, "a machine's pi keeps its state records apart from the Mac's, and the machine's env is set for the session");
  const macCommand = paneCommand(spec, "/Users/me/development/worktrees/passe/x");
  assert.ok(macCommand.startsWith("'exec' 'env' '-u'"), macCommand);
  assert.match(macCommand, /'PASSE_PI_STATE_DIR=\/Users\/me\/\.pi\/agent\/passe-state' /);
  assert.doesNotMatch(macCommand, /ORBENV/);
  const jailed = paneCommand(spec, onMac("jail", "/home/me/w"));
  assert.match(jailed, /'\/usr\/local\/bin\/jail' '--' 'claude' '--session-id' 'abc'$/, "a machine's launch command goes in front of the agent");
  assert.equal(agentUnder(11, "claude", new Map([[11, 1]]), new Map([[11, `${box} sh -c cd "$1" && shift && exec "$@" sh /home/me/w env -u CLAUDECODE /usr/local/bin/jail -- claude`]])), true, "a pane started through the launch command still counts as its agent");

  const enter = (cwd: string) => `${box} sh -c cd "$1" && shift && exec "$@" sh ${cwd}`;
  const boxArgs = (agent: string) => `${enter("/home/me/w")} env -u CLAUDECODE PASSE_TASK_ROUND= ${agent} --plugin-dir /Users/me/agent`;
  assert.equal(agentUnder(10, "claude", new Map([[10, 1]]), new Map([[10, boxArgs("claude")]])), true, "the machine's run command running claude counts as claude in the pane");
  assert.equal(agentUnder(10, "pi", new Map([[10, 1]]), new Map([[10, boxArgs("claude")]])), false);
  assert.equal(agentUnder(10, "pi", new Map([[10, 1]]), new Map([[10, boxArgs("/home/me/.local/bin/pi")]])), true);
  assert.equal(agentUnder(10, "pi", new Map([[10, 1]]), new Map([[10, `${boxArgs("claude")} 'the pi review said LGTM'`]])), false, "the word pi in a Claude prompt does not make the pane run pi");

  const record = (sessionId: string, pid: number, cwd: string, seenAt: number, onBox = true): Record_ => ({
    sessionId, pid, cwd, seenAt, file: `/sessions/${pid}.json`, ...(onBox ? { pidDomain: "linux:abc:4026531836" } : { pidDomain: "darwin" }),
  });
  const mac = record("mac", 500, "/Users/me/x", 5, false);
  const a = record("a", 500, "/home/me/w1", 10);
  const oldA = record("a", 12, "/home/me/w1", 1);
  const cleared = record("cleared", 77, "/home/me/w2", 8);
  const gone = record("gone", 88, "/home/me/w3", 9);
  const twinOne = record("t1", 31, "/home/me/w4", 9);
  const processes = {
    parents: new Map([[900, 1], [901, 1], [902, 1], [903, 1], [500, 1]]),
    args: new Map([
      [500, "/Users/me/.local/bin/claude"],
      [900, `${enter("/home/me/w1")} env claude --session-id a`],
      [901, `${enter("/home/me/w2")} env claude --resume before-clear`],
      [902, `${enter("/home/me/w4")} env claude --resume x1`],
      [903, `${enter("/home/me/w4")} env claude --resume x2`],
    ]),
  };
  const panes = [
    { target: "s1:@1.%1", pid: 900, cwd: inBox("/home/me/w1") },
    { target: "s2:@2.%2", pid: 901, cwd: inBox("/home/me/w2") },
    { target: "s4:@4.%4", pid: 902, cwd: inBox("/home/me/w4") },
    { target: "s4:@5.%5", pid: 903, cwd: inBox("/home/me/w4") },
    { target: "s3:@3.%3", pid: 500, cwd: "/Users/me/x" },
  ];
  const found = withMachineRecords([mac, a, oldA, cleared, gone, twinOne], processes, panes, () => "box");
  const by = (id: string, pid: number) => found.find((r: Record_) => r.sessionId === id && (r.machine ? r.file === `/sessions/${pid}.json` : true));
  assert.deepEqual(by("mac", 500), mac, "a Mac record is left as it is, even when a machine record has the same pid");
  assert.deepEqual(
    [by("a", 500)?.live, by("a", 500)?.pid, by("a", 500)?.tmux, by("a", 500)?.cwd, by("a", 500)?.machine],
    [true, 900, "s1:@1.%1", inBox("/home/me/w1"), "box"],
    "a machine record is live in the pane whose run command names its session; its pid is the run command's",
  );
  assert.equal(by("a", 12)?.live, false, "an older record of the same session is not live");
  assert.deepEqual([by("cleared", 77)?.live, by("cleared", 77)?.pid], [true, 901], "a session whose id changed keeps the only machine pane in its folder");
  assert.deepEqual([by("gone", 88)?.live, by("gone", 88)?.cwd], [false, inBox("/home/me/w3")], "a machine record with no pane is gone, under its Mac view path");
  assert.equal(by("t1", 31)?.live, false, "with two machine panes in one folder, a record named by neither is not guessed");
  assert.deepEqual(withMachineRecords([mac, a], processes, panes, () => undefined), [mac], "without the machine in plugin.json, its records are left out");
  let asked = false;
  withMachineRecords([mac], processes, panes, () => { asked = true; return "box"; });
  assert.equal(asked, false, "the machine provider is not asked when no record comes from a machine");

  const piRoot = join(home, "pi-sessions");
  const piState = join(home, "pi-state");
  mkdirSync(join(piRoot, "passe"), { recursive: true });
  const piFile = join(piRoot, "passe", "1_x.jsonl");
  writeFileSync(piFile, [
    { type: "session", version: 3, id: "22222222-2222-4222-8222-222222222222", timestamp: new Date().toISOString(), cwd: "/home/me/w5" },
    { type: "message", id: "u", parentId: null, timestamp: new Date().toISOString(), message: { role: "user", content: [{ type: "text", text: "hi" }] } },
  ].map((row) => JSON.stringify(row)).join("\n") + "\n");
  mkdirSync(join(piState, "machine-box"), { recursive: true });
  writeFileSync(join(piState, "machine-box", "4242.json"), JSON.stringify({ pid: 4242, sessionFile: piFile, status: "waiting", updatedAt: Date.now() }));
  writeFileSync(join(piState, "4242.json"), JSON.stringify({ pid: 4242, sessionFile: "/elsewhere.jsonl", status: "busy", updatedAt: Date.now() }));
  const piPane = { target: "p:@6.%6", pid: 950, cwd: inBox("/home/me/w5"), journalTranscript: piFile };
  const piProcesses = { parents: new Map([[950, 1]]), args: new Map([[950, `${enter("/home/me/w5")} env pi --session ${piFile} -e /Users/me/agent/pi/index.ts`]]) };
  const [boxPi, ...more] = piSessions(piProcesses, [piPane], piRoot, piState);
  const claudeSayingPi = { parents: new Map([[951, 1]]), args: new Map([[951, `${enter("/home/me/w5")} env claude --session-id c the pi review said LGTM`]]) };
  assert.deepEqual(piSessions(claudeSayingPi, [{ ...piPane, pid: 951, journalTranscript: undefined }], piRoot, piState), [], "a machine Claude whose prompt mentions pi is not a pi session");
  assert.equal(more.length, 0);
  assert.deepEqual(
    [boxPi?.pid, boxPi?.sessionId, boxPi?.cwd, boxPi?.address, boxPi?.machine, boxPi?.status],
    [950, "22222222-2222-4222-8222-222222222222", inBox("/home/me/w5"), "p:@6.%6", "box", "waiting"],
    "a machine pi is found by its pane's transcript, with its status from the machine's own state folder",
  );

  const writeBoxPiState = (body: object) => {
    const target = join(piState, "machine-box", "4242.json");
    const temporary = `${target}.${Math.random()}.tmp`;
    writeFileSync(temporary, JSON.stringify(body));
    renameSync(temporary, target);
  };
  const { launchedInPane } = await import("./fixture-records.ts");
  launchedInPane(piPane.target, inBox("/home/me/w5"), "pi", { machine: "box" });
  const scanBoxPi = () => {
    const line = lineOf({ processes: piProcesses, panes: { panes: [piPane], live: new Set([piPane.target]), takenAt: Date.now() }, args: [] });
    return line.sessions.find((one) => one.sessionId === "22222222-2222-4222-8222-222222222222");
  };

  writeBoxPiState({ pid: 4242, sessionFile: piFile, status: "idle", childProcess: true, updatedAt: Date.now() });
  const waitingOnJob = scanBoxPi();
  assert.deepEqual(
    [waitingOnJob?.status, waitingOnJob?.childProcess, waitingOnJob?.backgroundJob, waitingOnJob?.bucket, waitingOnJob?.detail],
    ["idle", true, true, "working", "waiting on background job"],
    "a machine pi with a reported child process is working on a background job without local ps visibility",
  );
  assert.equal(cutOff(waitingOnJob!, false), true, "a machine pi waiting on a background job counts as cut off on restart");

  const relayEntry = join(process.env.RELAY_QUEUE_DIR!, `${Date.now()}-${process.pid}.json`);
  writeFileSync(relayEntry, JSON.stringify({ pid: process.pid, task: inBox("/home/me/w5"), since: Date.now() }));
  const onRelay = scanBoxPi();
  assert.deepEqual([onRelay?.bucket, onRelay?.detail], ["needsYou", "request window waiting"], "an open relay takes precedence over a background job on a machine pi");
  unlinkSync(relayEntry);

  writeBoxPiState({ pid: 4242, sessionFile: piFile, status: "idle", childProcess: false, updatedAt: Date.now() });
  const backToIdle = scanBoxPi();
  assert.deepEqual(
    [backToIdle?.status, backToIdle?.childProcess, backToIdle?.backgroundJob, backToIdle?.bucket, backToIdle?.detail],
    ["idle", false, false, "idle", "turn ended, nothing running"],
    "a machine pi returns to idle once its reported child process clears",
  );

  assert.equal(transcriptFile("id", inBox("/home/me/w")), join(home, "projects", "-home-me-w", "id.jsonl"), "Claude on the machine names its project folder from the machine path");
  assert.equal(transcriptFile("id", "/Users/me/w"), join(home, "projects", "-Users-me-w", "id.jsonl"));

  const repo = inBox("/home/me/repo");
  mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(inBox("/home/me/.claude.json"), JSON.stringify({ projects: {} }));
  assert.equal(trustClaude(repo), "/home/me/repo");
  assert.deepEqual(JSON.parse(readFileSync(inBox("/home/me/.claude.json"), "utf8")).projects, { "/home/me/repo": { hasTrustDialogAccepted: true } }, "the machine's Claude config trusts the machine path");
  const piTrust = join(home, "pi-trust.json");
  assert.equal(trustPi(repo, piTrust), "/home/me/repo");
  assert.deepEqual(JSON.parse(readFileSync(piTrust, "utf8")), { "/home/me/repo": true }, "pi trust is keyed by the machine path");

  const session = (cwd: string, machine?: string) => ({ cwd, machine, address: "x" }) as unknown as Session;
  assert.equal(machineSessionAt(join(repo, "src"), [session("/Users/me/repo"), session(repo, "box")])?.cwd, repo, "passe called in a machine worktree belongs to the only machine session there");
  assert.equal(machineSessionAt("/Users/me/repo", [session(repo, "box")]), undefined, "a Mac caller is never matched by folder");
  assert.throws(() => machineSessionAt(repo, [session(repo, "box"), session(repo, "box")]), /2 sessions run in/);
} finally {
  rmSync(home, { recursive: true, force: true });
}

