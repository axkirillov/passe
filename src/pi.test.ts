import "./fixture-session-home.ts";
import { appendFileSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Processes } from "./line.ts";
import { piSessions, piTranscript } from "./fixture-pi-sessions.ts";
import type { Pane } from "./tmux.ts";

const root = mkdtempSync(join(tmpdir(), "passe-pi-"));
const project = join(root, "project");
mkdirSync(project);

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function processTable(nvim = "nvim +Pi"): Processes {
  return {
    parents: new Map([
      [30, 20],
      [20, 10],
    ]),
    args: new Map([
      [30, " pi  "],
      [20, nvim],
    ]),
  };
}

function pane(cwd = project, startedAt = Date.now() - 10_000): Pane {
  return { target: "fixture:@1.%1", pid: 20, cwd, startedAt };
}

function transcript(cwd = project): string {
  const dir = join(root, "--fixture--");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${cwd === project ? "one" : "two"}.jsonl`);
  const rows = [
    { type: "session", version: 3, id: "11111111-1111-4111-8111-111111111111", timestamp: "2026-09-08T12:00:00.000Z", cwd },
    { type: "message", id: "u", parentId: null, timestamp: "2026-09-08T12:00:01.000Z", message: { role: "user", content: [{ type: "text", text: "Do it" }] } },
    { type: "message", id: "a", parentId: "u", timestamp: "2026-09-08T12:00:02.000Z", message: { role: "assistant", model: "gpt-fixture", content: [{ type: "toolCall", id: "tc", name: "read", arguments: { path: join(cwd, "src/pi.ts") } }] } },
    { type: "message", id: "r", parentId: "a", timestamp: "2026-09-08T12:00:03.000Z", message: { role: "toolResult", toolCallId: "tc", content: [{ type: "text", text: "file" }] } },
    { type: "message", id: "b", parentId: "r", timestamp: "2026-09-08T12:00:04.000Z", message: { role: "assistant", model: "gpt-fixture", usage: { input: 42, cacheRead: 8 }, content: [{ type: "text", text: "All done" }] } },
    { type: "message", id: "x", parentId: "b", timestamp: "2026-09-08T12:00:05.000Z", message: { role: "assistant", content: [{ type: "toolCall", id: "abandoned", name: "write", arguments: { path: "wrong" } }] } },
    { type: "session_info", id: "n", parentId: "b", timestamp: "2026-09-08T12:00:05.000Z", name: "Fixture session" },
    { type: "model_change", id: "m", parentId: "n", timestamp: "2026-09-08T12:00:06.000Z", provider: "fixture", modelId: "gpt-chosen" },
    { type: "thinking_level_change", id: "t", parentId: "m", timestamp: "2026-09-08T12:00:07.000Z", thinkingLevel: "high" },
  ];
  writeFileSync(file, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  return file;
}

const file = transcript();
const [found] = piSessions(processTable(), [pane()], root);
check("a pi descendant is joined to its tmux pane", [found?.pid, found?.address], [30, "fixture:@1.%1"]);
check("the transcript header identifies the session", [found?.sessionId, found?.cwd], ["11111111-1111-4111-8111-111111111111", project]);
check("a session id is turned back into its transcript file", piTranscript("11111111-1111-4111-8111-111111111111", root), file);
check("an id with no transcript resolves to nothing", piTranscript("pi:30", root), undefined);
check("a missing sessions directory resolves to nothing", piTranscript("11111111-1111-4111-8111-111111111111", join(root, "gone")), undefined);
check("the latest session name labels it", found?.name, "Fixture session");
check("a final answer is idle and becomes the last words", [found?.status, found?.tail.lastWords], ["idle", "All done"]);
check("it last spoke on the active branch", found?.tail.spokeAt, Date.parse("2026-09-08T12:00:04.000Z"));
check("the active branch supplies model, effort, and context", [found?.tail.model, found?.tail.effort, found?.tail.context], ["gpt-chosen", "high", 50]);
check("completed calls remain in the trail", found?.tail.steps.map((step) => [step.label, step.running]), [["read src/pi.ts", false]]);

const underClaude: Processes = { parents: new Map([[40, 35], [35, 20]]), args: new Map([[40, "pi /tmp/fixture.cjs"], [35, "node src/background-job.test.ts"], [20, "/home/me/.nix-profile/bin/claude --session-id x"]]) };
check("a pi process started inside a Claude session is not a session", piSessions(underClaude, [pane()], root), []);

const defaulted = mkdtempSync(join(tmpdir(), "passe-pi-default-"));
const opened = join(defaulted, "project");
mkdirSync(opened);
mkdirSync(join(defaulted, "--fixture--"));
writeFileSync(
  join(defaulted, "--fixture--", "one.jsonl"),
  [
    { type: "session", version: 3, id: "22222222-2222-4222-8222-222222222222", timestamp: "2026-09-08T12:00:00.000Z", cwd: opened },
    { type: "model_change", id: "m", parentId: null, timestamp: "2026-09-08T12:00:01.000Z", provider: "openai-codex", modelId: "gpt-6.2-sol" },
    { type: "message", id: "u", parentId: "m", timestamp: "2026-09-08T12:00:02.000Z", message: { role: "user", content: [{ type: "text", text: "Do it" }] } },
    { type: "message", id: "a", parentId: "u", timestamp: "2026-09-08T12:00:03.000Z", message: { role: "assistant", model: "gpt-6.2-sol", provider: "openai-codex", usage: { input: 10 }, content: [{ type: "text", text: "Done" }] } },
  ]
    .map((row) => JSON.stringify(row))
    .join("\n") + "\n",
);
const [onDefault] = piSessions(processTable(), [pane(opened)], defaulted);
check(
  "a session that never changed model still names the provider its answers came from",
  [onDefault?.tail.model, onDefault?.tail.provider, onDefault?.tail.cacheLifeMs],
  ["gpt-6.2-sol", "openai-codex", undefined],
);

for (const [label, provider, modelId, expectedCacheLifeMs] of [
  ["gemini gets a 10-minute cache life", "google", "gemini-4-neon", 10 * 60_000],
  ["pi claude gets a 5-minute cache life", "anthropic", "claude-opus-4-6", 5 * 60_000],
] as const) {
  const ttlRoot = mkdtempSync(join(tmpdir(), "passe-pi-ttl-"));
  const ttlProject = join(ttlRoot, "project");
  mkdirSync(ttlProject);
  mkdirSync(join(ttlRoot, "--fixture--"));
  writeFileSync(
    join(ttlRoot, "--fixture--", "one.jsonl"),
    [
      { type: "session", version: 3, id: `ttl-${provider}`, timestamp: "2026-09-08T12:00:00.000Z", cwd: ttlProject },
      { type: "model_change", id: "m", parentId: null, timestamp: "2026-09-08T12:00:01.000Z", provider, modelId },
      { type: "message", id: "a", parentId: "m", timestamp: "2026-09-08T12:00:02.000Z", message: { role: "assistant", model: modelId, provider, usage: { input: 10 }, content: [{ type: "text", text: "Done" }] } },
    ].map((row) => JSON.stringify(row)).join("\n") + "\n",
  );
  const [ttlSession] = piSessions(processTable(), [pane(ttlProject)], ttlRoot);
  check(label, ttlSession?.tail.cacheLifeMs, expectedCacheLifeMs);
}

appendFileSync(file, JSON.stringify({
  type: "message",
  id: "c",
  parentId: "t",
  timestamp: "2026-09-08T12:00:08.000Z",
  message: { role: "assistant", model: "gpt-running", content: [{ type: "toolCall", id: "live", name: "bash", arguments: { command: "pnpm test" } }] },
}) + "\n");
const [active] = piSessions(processTable(), [pane()], root);
check("an appended unanswered call is read incrementally as running", [active?.status, active?.tail.steps[0]?.running, active?.tail.model], ["shell", true, "gpt-running"]);

const other = join(root, "other");
mkdirSync(other);
const resumed = transcript(other);
const [exact] = piSessions(processTable(`nvim +PiResume ${resumed}`), [pane(project)], root);
check("PiResume chooses its exact transcript instead of the pane cwd", exact?.cwd, other);

const old = new Date(Date.now() - 60_000);
utimesSync(file, old, old);
const [starting] = piSessions(processTable(), [pane(project, Date.now())], root);
check("an old conversation is not mistaken for a fresh pi launch", [starting?.sessionId, starting?.status], ["pi:30", "starting"]);

const stateDir = mkdtempSync(join(tmpdir(), "passe-pi-state-"));
const recorded = transcript(other);
writeFileSync(join(stateDir, "30.json"), JSON.stringify({ pid: 30, sessionFile: recorded, status: "waiting", updatedAt: Date.now() }));
const [fromRecord] = piSessions(processTable(), [pane(project)], root, stateDir);
check("a pi state record names the transcript and the status", [fromRecord?.cwd, fromRecord?.status], [other, "waiting"]);
writeFileSync(join(stateDir, "30.json"), JSON.stringify({ pid: 30, sessionFile: recorded, status: "waiting", updatedAt: Date.now() - 60_000 }));
const [staleRecord] = piSessions(processTable(), [pane(project, Date.now() - 10_000)], root, stateDir);
check("a record older than the process is ignored", staleRecord?.status === "waiting", false);

const routersRoot = mkdtempSync(join(tmpdir(), "passe-pi-routers-"));
const routerFiles = ["older", "newer"].map((id, index) => {
  const file = join(routersRoot, `${id}.jsonl`);
  writeFileSync(file, JSON.stringify({ type: "session", id, cwd: project, timestamp: new Date(10_000 + index * 10_000).toISOString() }) + "\n");
  utimesSync(file, new Date(11_000 + index * 10_000), new Date(11_000 + index * 10_000));
  return file;
});
const routers: Processes = {
  parents: new Map(), args: new Map([[100, "pi"], [200, "pi"]]),
  startedAt: new Map([[100, 10_000], [200, 20_000]]),
};
const routerPanes: Pane[] = routerFiles.map((piTranscript, index) => ({
  target: `router-${index}:@${index}.%${index}`, pid: (index + 1) * 100, cwd: project, journalTranscript: piTranscript,
}));
const routerIds = () => piSessions(routers, routerPanes, routersRoot).map(s => s.sessionId);
check("same-cwd routers retain their launched transcripts with erased process arguments", routerIds(), ["older", "newer"]);
utimesSync(routerFiles[0]!, new Date(30_000), new Date(30_000));
check("router identities do not change when transcript modification order changes", routerIds(), ["older", "newer"]);
const missingPane = { ...routerPanes[0]!, journalTranscript: join(routersRoot, "missing.jsonl") };
check("a missing explicit transcript never borrows a different conversation",
  piSessions(routers, [missingPane, routerPanes[1]!], routersRoot).map(s => s.sessionId), ["pi:100", "newer"]);
check("an unbound pane cannot steal a transcript reserved by a bound pane",
  piSessions(routers, [{ ...routerPanes[0]!, journalTranscript: undefined }, { ...routerPanes[1]!, journalTranscript: routerFiles[0] }], routersRoot).map(s => s.sessionId), ["newer", "older"]);
check("duplicate explicit references never fall back to an unrelated transcript",
  piSessions(routers, [routerPanes[0]!, { ...routerPanes[1]!, journalTranscript: routerFiles[0] }], routersRoot).map(s => s.sessionId), ["older", "pi:200"]);
check("a current resume command takes precedence over the pane's original binding",
  piSessions({ ...routers, args: new Map([[100, `pi --session '${routerFiles[1]}'`]]) }, [routerPanes[0]!], routersRoot)[0]?.sessionId, "newer");

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
