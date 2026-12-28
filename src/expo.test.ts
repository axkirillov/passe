import "./fixture-harness-host.ts";
import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "expo-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
const { installSessionPlugin } = await import("./fixture-session-plugins.ts");
installSessionPlugin("expo");
const O = await import("./expo.ts");
const { roundDir, taskHome } = await import("./paths.ts");
const expoSettingsFile = join(taskHome(), "plugins", "expo", "plugin.json");
function expoSettings(value?: object): void {
  if (!value) return rmSync(expoSettingsFile, { force: true });
  mkdirSync(dirname(expoSettingsFile), { recursive: true });
  writeFileSync(expoSettingsFile, JSON.stringify(value));
}
const { sessionSettings } = await import("../plugins/claude/harness.ts");
const { transcriptFile } = await import("../plugins/claude/transcript.ts");

const started = 1_800_000_000_000;
const alive = () => true;
const gone = () => false;
const expoCwd = join(home, "expo-folder");
const expo = (sessionId: string) => JSON.stringify({ pid: 4242, sessionId, started, cwd: expoCwd }) + "\n";
const round = (name: string, files: Record<string, string>) => {
  const dir = roundDir(name);
  mkdirSync(dir, { recursive: true });
  for (const [file, body] of Object.entries(files)) writeFileSync(join(dir, file), body);
  return dir;
};

try {
  const pending = round("20261029-110000-pending", { "accepted.md": "a task\n", "expo.json": expo("pending") });
  round("20261029-110001-routed", { "accepted.md": "a task\n", "expo.json": expo("routed"), worktree: "/tmp/tree\n" });
  round("20261029-110002-failed", { "accepted.md": "a task\n", "expo.json": expo("failed"), "failed.md": "# no\n" });
  round("20261029-110003-unstarted", { "accepted.md": "a task\n" });
  round("20261029-110004-broken", { "accepted.md": "a task\n", "expo.json": "{ not json\n" });
  round("20261029-110005-anonymous", { "accepted.md": "a task\n", "expo.json": JSON.stringify({ pid: 4242, started }) + "\n" });
  round("20261029-110006-no-pid", { "accepted.md": "a task\n", "expo.json": JSON.stringify({ pid: 0, sessionId: "x", started }) + "\n" });

  const candidates = (await O.expoCandidates());
  assert.deepEqual(candidates, [{ pid: 4242, sessionId: "pending", started, cwd: expoCwd, agent: "claude", dir: pending, hostPhase: null }], "only an unrouted, unfailed, readable expo is watched");
  const [candidate] = candidates;

  assert.equal(O.verdict(candidate, alive, started + O.expoLimit - 1), "running");
  assert.equal(O.verdict(candidate, alive, started + O.expoLimit), "overdue");
  assert.equal(O.verdict(candidate, gone, started), "exited");
  writeFileSync(join(pending, "worktree"), "/tmp/routed-now\n");
  assert.equal(O.verdict(candidate, gone, started), "running", "a route completed after discovery is not failed");
  rmSync(join(pending, "worktree"));
  writeFileSync(join(pending, "expo.json"), expo("replacement"));
  assert.equal(O.verdict(candidate, gone, started), "running", "a replaced expo is not the discovered candidate");
  writeFileSync(join(pending, "expo.json"), expo("pending"));

  writeFileSync(join(pending, "expo.log"), Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n") + "\n");
  O.markUnrouted(pending, "exited");
  const exited = readFileSync(join(pending, "failed.md"), "utf8");
  assert.match(exited, /never routed/);
  assert.match(exited, /ended without calling `passe start`/);
  assert.match(exited, /line 29/);
  assert.doesNotMatch(exited, /line 9\n/, "only the tail of the log is quoted");
  assert.ok(exited.includes(join(pending, "accepted.md")));
  assert.equal(O.verdict(candidate, gone, started), "running", "a failed round is no longer watched");

  const ended = round("20261029-110008-ended", { "accepted.md": "a note\nsecond line\n", "expo.json": expo("ended") });
  assert.ok((await O.expoCandidates()).some((one) => one.sessionId === "ended"));
  const asked = O.expoEndAsk("a note\n\nsecond line\n", "It is a note, not work.");
  assert.match(asked, /^# No session needed\n/);
  assert.match(asked, /## Why\n\nIt is a note, not work\.\n/);
  assert.match(asked, /## The task\n\n> a note\n>\n> second line\n$/);
  assert.equal(O.markEnded(ended), "The expo gave no reason.");
  O.saveExpoReason(ended, " It is a note, not work. ");
  assert.equal(O.markEnded(ended), "It is a note, not work.");
  assert.equal(O.recordExpoFeedback(ended, "ended"), false, "confirmed closure needs no follow-up");
  const endedNote = readFileSync(join(ended, "ended.md"), "utf8");
  assert.match(endedNote, /^# The expo ended the task\n\nIt is a note, not work\.\n/);
  assert.ok(endedNote.includes(join(ended, "accepted.md")));
  assert.ok(!(await O.expoCandidates()).some((one) => one.sessionId === "ended"), "an ended round is not watched for a route");

  const overdue = round("20261029-110007-overdue", { "accepted.md": "a task\n", "expo.json": expo("overdue") });
  O.markUnrouted(overdue, "overdue");
  const stopped = readFileSync(join(overdue, "failed.md"), "utf8");
  assert.match(stopped, /ran for 5 minutes/);
  assert.doesNotMatch(stopped, /Its last output/, "no log, no quote");

  const refused = round("20261029-110008-refused", { "accepted.md": "a task\n", "expo.json": expo("refused"), "handoff-failed": "the repository is not a git repository\n" });
  O.markUnrouted(refused, "exited");
  assert.match(readFileSync(join(refused, "failed.md"), "utf8"), /called `passe start`, and it failed:\n\n```\nthe repository is not a git repository\n```/);

  const offline = round("20261029-110010-offline", { "accepted.md": "a task\n", "expo.json": expo("offline") });
  const transcript = transcriptFile("offline", expoCwd);
  mkdirSync(dirname(transcript), { recursive: true });
  const apiError = (formatted: string) => JSON.stringify({ type: "system", subtype: "api_error", error: { message: "Connection error.", formatted } });
  writeFileSync(transcript, [apiError("first try"), "{ torn", apiError("Can't reach the API server (ENOTFOUND)")].join("\n") + "\n");
  O.markUnrouted(offline, "overdue");
  const unreachable = readFileSync(join(offline, "failed.md"), "utf8");
  assert.match(unreachable, /last call to the Claude API failed:\n\n```\nCan't reach the API server \(ENOTFOUND\)\n```/);
  assert.doesNotMatch(unreachable, /first try/, "only the last API error is quoted");
  assert.doesNotMatch(stopped, /Claude API/, "no transcript, no API error");

  const real = round("20261029-110009-real", { "accepted.md": "a task\n" });
  const unused = () => { throw new Error("the other launcher was used"); };
  writeFileSync(join(home, "claude.json"), "{}\n");
  let opened: { name: string; command: string[]; cwd: string; env: Record<string, string> } | undefined;
  const trees = join(home, "trees");
  const makeTree = (name: string) => {
    const tree = join(trees, `expo-${name}`);
    mkdirSync(tree, { recursive: true });
    return tree;
  };
  const realTree = join(home, "task", "expo");
  const spawned = O.startExpo(real, unused, (name, command, options) => {
    opened = { name, command, ...options };
    return { pid: process.pid, address: `${name}:@1.%1` };
  }, undefined, () => ["running  passe/router  2m ago  set the router model"]);
  const prompt = opened!.command.at(-1)!;
  assert.match(prompt, /<task>\na task\n<\/task>/, "the expo reads the task in its prompt");
  assert.match(prompt, /<sessions>\nrunning  passe\/router  2m ago  set the router model\n<\/sessions>/, "the expo reads the sessions in its prompt");
  assert.doesNotMatch(prompt, /<routing>/, "without a routing file the prompt has no routing rules");
  assert.equal(opened?.name, "expo-20261029-110009-real", "the tmux session is named after the round");
  assert.equal(opened?.env.PASSE_TASK_ROUND, real);
  assert.equal(opened?.cwd, realTree, "the expo runs in the shared expo folder, so its system prompt matches the cache of earlier expos");
  assert.ok(existsSync(realTree), "passe makes the shared expo folder");
  assert.ok(O.isExpoCwd(realTree), "a session in the shared expo folder is an expo");
  assert.equal(opened?.command[0], "claude");
  assert.ok(!opened?.command.includes("-p"), "an interactive expo is not run with -p");
  assert.ok(opened?.command.includes("auto"));
  const launched = JSON.parse(readFileSync(opened!.command[opened!.command.indexOf("--settings") + 1]!, "utf8"));
  assert.deepEqual(launched.permissions, JSON.parse(readFileSync(sessionSettings(), "utf8")).permissions, "the expo denies what would prompt, as every passe session does");
  assert.ok(launched.hooks.SessionStart && launched.hooks.SessionEnd, "the expo reports to its record");
  assert.match(opened?.env.PASSE_SESSION ?? "", /^\d{8}-\d{6}-/, "an interactive expo gets its record id");
  assert.deepEqual(spawned, { pid: process.pid, sessionId: spawned.sessionId, started: spawned.started, cwd: realTree, agent: "claude", address: "expo-20261029-110009-real:@1.%1" });
  assert.deepEqual(O.readExpo(real), spawned);
  assert.equal(JSON.parse(readFileSync(join(home, "claude.json"), "utf8")).projects[realTree].hasTrustDialogAccepted, true, "the expo's folder is trusted, so no trust prompt stops it");

  const [interactive] = await O.expoCandidates(["20261029-110009-real"]);
  assert.equal(O.verdict(interactive, alive, spawned.started + O.expoLimit * 10), "running", "an interactive expo has no time or idle limit");
  assert.equal(O.verdict(interactive, gone, started), "exited");
  const failedStart = join(real, "handoff-failed");
  writeFileSync(failedStart, "EACCES: permission denied, mkdir '/vm/repos/org'\n");
  const failedAt = statSync(failedStart).mtimeMs;
  assert.equal(O.verdict(interactive, alive, failedAt + O.failedStartGrace - 1), "running", "an expo whose passe start just failed has time to try again");
  assert.equal(O.verdict(interactive, alive, failedAt + O.failedStartGrace), "failed", "an expo left idle after a failed passe start does not hang");
  rmSync(failedStart);

  const said = transcriptFile(spawned.sessionId, realTree);
  mkdirSync(dirname(said), { recursive: true });
  writeFileSync(said, JSON.stringify({ type: "assistant", timestamp: new Date(started).toISOString(), message: { id: "m1", role: "assistant", content: [{ type: "text", text: "Which repository is this for?" }] } }) + "\n");
  O.markUnrouted(real, "exited");
  assert.match(readFileSync(join(real, "failed.md"), "utf8"), /Which repository is this for\?/, "the expo's last words are quoted");

  assert.deepEqual(O.expoSessions().get(spawned.sessionId), { dir: real, task: "a task", unrouted: true, routed: false, address: "expo-20261029-110009-real:@1.%1" });
  assert.deepEqual(O.routedExpos(["20261029-110009-real"]), []);
  writeFileSync(join(real, "worktree"), "/tmp/tree\n");
  assert.deepEqual(O.routedExpos(["20261029-110009-real", "20261029-110001-routed"]), [{ ...spawned, dir: real }], "only a routed expo with a pane is ended");
  O.finishExpo({ cwd: realTree, dir: real });
  assert.ok(existsSync(realTree), "ending an expo keeps the shared folder for the next one");
  assert.deepEqual(O.routedExpos(["20261029-110009-real"]), [], "an expo that was ended once is not ended again after a restart");
  assert.equal(O.expoSessions().get(spawned.sessionId)?.routed, true);

  const detachedRound = round("20261029-110011-detached", { "accepted.md": "a task\n" });
  expoSettings({ interactive: false });
  let args: string[] = [];
  const detached = O.startExpo(detachedRound, (_command, given, options) => {
    args = given;
    assert.equal(options.env.PASSE_TASK_ROUND, detachedRound);
    return { pid: process.pid };
  }, unused, makeTree, () => []);
  expoSettings();
  assert.equal(args[0], "-p", "interactive false brings back claude -p");
  assert.equal(detached.address, undefined);
  assert.deepEqual(O.readExpo(detachedRound), detached);
  assert.equal(O.expoOf({ pid: 1, sessionId: "s", started: 1, cwd: "/x" })?.agent, "claude", "an expo.json written before pi expos ran claude");

  const piRound = round("20261029-110012-on-pi", { "accepted.md": "a task\n" });
  const piTree = join(trees, "expo-20261029-110012-on-pi");
  expoSettings({ agent: "pi", spec: "openai-codex/gpt-6.2-sol", effort: "xhigh" });
  let onPi: { name: string; command: string[]; cwd: string; env: Record<string, string> } | undefined;
  const piExpo = O.startExpo(piRound, unused, (name, command, options) => {
    onPi = { name, command, ...options };
    return { pid: process.pid, address: `${name}:@1.%1` };
  }, makeTree, () => []);
  assert.ok(onPi?.command.includes("--no-skills"), "a pi expo loads no skills");
  expoSettings();
  assert.equal(onPi?.command[0], "pi");
  assert.ok(!onPi?.command.includes("-p"), "an interactive pi expo is not run with -p");
  assert.deepEqual(onPi?.command.slice(onPi.command.indexOf("--model"), onPi.command.indexOf("--session-id")), ["--model", "openai-codex/gpt-6.2-sol", "--thinking", "xhigh"]);
  assert.equal(onPi?.command[onPi.command.indexOf("--tools") + 1], "read,grep,find,ls,bash", "a pi expo cannot write or edit files");
  assert.ok(onPi?.command.some((arg) => arg.endsWith(join("pi", "expo.ts"))), "a pi expo loads the extension that limits its bash");
  assert.deepEqual(JSON.parse(onPi!.env.PASSE_EXPO_COMMANDS), ["passe sessions", "passe start", "passe expo done"], "without settings a pi expo runs only passe's commands");
  assert.equal(onPi?.env.PASSE_TASK_ROUND, piRound);
  assert.deepEqual(O.readExpo(piRound), piExpo);
  assert.equal(piExpo.agent, "pi");
  assert.deepEqual(O.expoIdentity(piExpo).agent, "pi", "passe start records the expo as a pi session");
  assert.ok(JSON.parse(readFileSync(join(home, "pi-trust.json"), "utf8")), "the pi expo's folder is trusted");

  const piSaid = join(home, "pi-sessions", "on-pi.jsonl");
  mkdirSync(dirname(piSaid), { recursive: true });
  writeFileSync(piSaid, [
    { type: "session", id: piExpo.sessionId, cwd: piTree, timestamp: new Date(started).toISOString() },
    { type: "message", id: "a", parentId: null, timestamp: new Date(started).toISOString(), message: { role: "assistant", content: [{ type: "text", text: "Which repository on pi?" }] } },
  ].map((row) => JSON.stringify(row)).join("\n") + "\n");
  assert.equal(O.expoTranscript(piExpo), piSaid);
  O.markUnrouted(piRound, "exited");
  assert.match(readFileSync(join(piRound, "failed.md"), "utf8"), /Which repository on pi\?/, "a pi expo's last words are quoted");
  const pluggedRound = round("20261029-110013-plugged", { "accepted.md": "a task\n" });
  const elsewhere = join(home, "elsewhere");
  const replacement = (plan: Record<string, unknown>) => () => ({ version: 1 as const, id: "mine", plan: () => ({ agent: "claude", spec: "claude-opus-5-5", effort: "medium", interactive: false, folder: elsewhere, prompt: "route it", commands: ["gh"], ...plan }) as never });
  let plugged: string[] = [];
  const pluggedExpo = O.startExpo(pluggedRound, (_command, given) => { plugged = given; return { pid: process.pid }; }, unused, undefined, () => [], replacement({}));
  assert.equal(pluggedExpo.cwd, elsewhere, "a replacement expo picks its own folder");
  assert.ok(existsSync(elsewhere));
  assert.ok(O.isExpoCwd(elsewhere), "passe remembers every folder an expo ran in");
  assert.equal(plugged.at(-1), "route it", "the replacement's prompt is what the expo reads");
  assert.ok(plugged.some((arg) => arg.includes("Bash(passe start:*)") && arg.includes("Bash(gh:*)")), "passe's own commands come first and the plugin adds its own");
  for (const [bad, why] of [[{ effort: "warp" }, /supported claude effort/], [{ folder: "relative" }, /folder must be an absolute path/], [{ prompt: "" }, /no prompt/], [{ commands: ["two\nlines"] }, /one-line strings/]] as const) {
    assert.throws(() => O.startExpo(pluggedRound, unused, unused, undefined, () => [], replacement(bad)), why);
  }
  assert.equal(O.expoOf({ pid: 1, sessionId: "s", started: 1, cwd: "/x", tmux: "s:@1.%1" })?.address, "s:@1.%1", "an expo.json written by an older build under the key tmux keeps its pane");
  console.log("ok   expo discovery, verdicts, failure notes and launch record");
} finally { rmSync(home, { recursive: true, force: true }); }
